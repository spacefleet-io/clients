# -*- coding: utf-8 -*-
"""LIB-SHOW-01: looks for new episodes of the shows in the library, once a day per show still airing.

The same rules as every other Badger app, which run `packages/metadata-client/src/showChecks.ts` (when a show is due,
the pass, the record the devices share) and `packages/shared/src/showEpisodes.ts` (the merge). The rules are held to
those by `tests/show_check_vectors.json`, which the TypeScript code generates.

The background sync runs one pass: it catches up, asks the metadata service about one due show at a time, catches up
again, merges the answer into the complete stored title and publishes it. It only ever adds: an episode the service
no longer lists is for the desktop to ask about (LIB-SHOW-02/04), which `missing` in the shared record tells it.
"""
import datetime
import json
import time
import uuid

import core
import localized_texts
from compat import HAVE_KODI, log
from metadata import MetadataRequestError, MetadataUnavailableError, NoTicketError
from ops_sql import PLAYBACK_KEYS, write_op_stream_version

if HAVE_KODI:
    import xbmc

DAY_SECONDS = 24 * 60 * 60
# Gap between two shows: one lookup at a time.
REQUEST_GAP_SECONDS = 2.0
MAX_CONSECUTIVE_FAILURES = 3
# The synced setting that says when each show was last checked, by any device.
SETTING_KEY = "show_checks_v1"
# A shared check dated later than this is from a device whose clock is wrong: it must not silence the others.
CLOCK_TOLERANCE_SECONDS = 60 * 60
FINISHED_STATUSES = ("ended", "canceled", "cancelled")
# Fixed forever, in every client: the ids of new rows derive from it.
ID_NAMESPACE = uuid.UUID(hex="6f1d3c1c5b0e4c539a5e8c1f2f7d6b42")

# This device's own record of its checks, for as long as the service runs: {media id: entry}.
_own = {}


# ------------------------------------------------------------------ the merge (showEpisodes.ts)

def _number(value):
    """`Number(value)`, 0 when it is not a finite number."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0
    if number != number or number in (float("inf"), float("-inf")):
        return 0
    return int(number) if number == int(number) else number


def _rows(value):
    return [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []


def show_answer(item):
    """`showAnswer`: the answer with every field in place."""
    total = _number(item.get("totalEpisodes"))
    return {
        "seasons": [{
            "seasonNumber": _number(s.get("seasonNumber")), "name": s.get("name") or "", "overview": s.get("overview"),
            "posterPath": s.get("posterPath"), "episodeCount": _number(s.get("episodeCount")), "airDate": s.get("airDate"),
        } for s in _rows(item.get("seasons"))],
        "episodes": [{
            "seasonNumber": _number(e.get("seasonNumber")), "episodeNumber": _number(e.get("episodeNumber")),
            "name": e.get("name") or "", "overview": e.get("overview"), "stillPath": e.get("stillPath"), "airDate": e.get("airDate"),
        } for e in _rows(item.get("episodes"))],
        "totalEpisodes": total if total > 0 else None,
    }


def _slot(row):
    return row["seasonNumber"], row["episodeNumber"]


def _season(row):
    return row["seasonNumber"]


def _first_by(rows, key_of):
    out = {}
    for row in rows:
        out.setdefault(key_of(row), row)
    return out


def _derived_id(name, taken):
    """The id of a new row, the same on every device that adds it; the next free one when a moved row holds it."""
    found, suffix = str(uuid.uuid5(ID_NAMESPACE, name)), 2
    while found in taken:
        found, suffix = str(uuid.uuid5(ID_NAMESPACE, "%s:%d" % (name, suffix))), suffix + 1
    return found


def _filled(value, other):
    return other if value is None else value


def merge_show_episodes(media_id, stored, answer, today):
    """`mergeShowEpisodes` in its `refresh` mode: what the answer adds to and changes in the stored lists. A stored row
    keeps its id and nothing is dropped. An episode's name, overview and still are replaced only while it is
    provisional (a placeholder or empty name, or an air date today or later); otherwise only empty fields are filled."""
    added_episodes, updated_episodes = [], []
    taken = set(row["id"] for row in stored["episodes"])
    stored_episodes = _first_by(stored["episodes"], _slot)
    for slot, episode in _first_by(answer["episodes"], _slot).items():
        row = stored_episodes.get(slot)
        if row is None:
            new_id = _derived_id("episode:%s:%s:%s" % ((media_id,) + slot), taken)
            taken.add(new_id)
            added_episodes.append(dict(episode, id=new_id))
            continue
        provisional = (not row["name"] or row["name"] == "Episode %s" % row["episodeNumber"]
                       or (row["airDate"] is not None and row["airDate"] >= today))
        changed = dict(row, airDate=_filled(episode["airDate"], row["airDate"]))
        if provisional:
            changed.update(name=episode["name"] or row["name"], overview=_filled(episode["overview"], row["overview"]),
                           stillPath=_filled(episode["stillPath"], row["stillPath"]))
        else:
            changed.update(overview=_filled(row["overview"], episode["overview"]),
                           stillPath=_filled(row["stillPath"], episode["stillPath"]))
        if changed != row:
            updated_episodes.append(changed)

    added_seasons, updated_seasons = [], []
    taken = set(row["id"] for row in stored["seasons"])
    stored_seasons = _first_by(stored["seasons"], _season)
    for number, season in _first_by(answer["seasons"], _season).items():
        row = stored_seasons.get(number)
        if row is None:
            new_id = _derived_id("season:%s:%s" % (media_id, number), taken)
            taken.add(new_id)
            added_seasons.append(dict(season, id=new_id))
            continue
        changed = dict(row, name=row["name"] or season["name"], overview=_filled(row["overview"], season["overview"]),
                       posterPath=_filled(row["posterPath"], season["posterPath"]), episodeCount=season["episodeCount"],
                       airDate=_filled(season["airDate"], row["airDate"]))
        if changed != row:
            updated_seasons.append(changed)

    total = answer["totalEpisodes"]
    if total is not None and total == _number(stored["totalEpisodes"]):
        total = None
    return {
        "addedSeasons": added_seasons, "updatedSeasons": updated_seasons,
        "addedEpisodes": added_episodes, "updatedEpisodes": updated_episodes, "totalEpisodes": total,
        "changed": bool(total is not None or added_seasons or updated_seasons or added_episodes or updated_episodes),
    }


def apply_show_merge(details, merge):
    """`applyShowMerge`: the title with the merge applied, its lists in season and episode order."""
    seasons = dict((row["id"], row) for row in merge["updatedSeasons"])
    episodes = dict((row["id"], row) for row in merge["updatedEpisodes"])
    return dict(
        details,
        totalEpisodes=_filled(merge["totalEpisodes"], details["totalEpisodes"]),
        seasons=sorted([seasons.get(row["id"], row) for row in details["seasons"]] + merge["addedSeasons"], key=_season),
        episodes=sorted([episodes.get(row["id"], row) for row in details["episodes"]] + merge["addedEpisodes"], key=_slot))


def split_by_listing(stored, answer):
    """`splitByListing`: (listed, not listed) stored episodes. One counts as not listed only when its season's answered
    list is complete: as many episodes as the season's own count."""
    answered = {}
    for episode in answer["episodes"]:
        answered.setdefault(episode["seasonNumber"], set()).add(episode["episodeNumber"])
    complete = set(s["seasonNumber"] for s in answer["seasons"]
                   if s["episodeCount"] > 0 and len(answered.get(s["seasonNumber"], ())) == s["episodeCount"])
    listed = [row for row in stored if row["episodeNumber"] in answered.get(row["seasonNumber"], ())]
    not_listed = [row for row in stored
                  if row["seasonNumber"] in complete and row["episodeNumber"] not in answered[row["seasonNumber"]]]
    return listed, not_listed


# ------------------------------------------------------------------ when a show is due (showChecks.ts)

def _seconds(value):
    """`Date.parse` in seconds, None when unreadable."""
    try:
        parsed = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    return (parsed if parsed.tzinfo else parsed.replace(tzinfo=datetime.timezone.utc)).timestamp()


def _iso(seconds):
    return datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def due_reason(entry, now):
    """`showCheckDueReason`: "never" | "stale" | "air-day", or None when the show is not due at `now` (epoch seconds)."""
    failed_at = _seconds((entry or {}).get("lastFailedAt"))
    if failed_at is not None and now - failed_at < DAY_SECONDS:
        return None
    if not entry or entry["refreshedAt"] == "":
        return "never"
    if (entry["status"] or "").strip().lower() in FINISHED_STATUSES:
        return None
    refreshed_at = _seconds(entry["refreshedAt"])
    if refreshed_at is None or now - refreshed_at >= DAY_SECONDS:
        return "stale"
    air_date = entry["nextEpisodeAirDate"]
    if air_date and air_date <= _iso(now)[:10] and entry["refreshedAt"][:10] < air_date:
        return "air-day"
    return None


def _text(value):
    return value if isinstance(value, str) else None


def _last_attempt(check):
    return max(_seconds(check["checkedAt"]) or 0, _seconds(check.get("failedAt")) or 0)


def parse_shared(raw, now):
    """`parseSharedShowChecks`: {media id: check}. Anything unreadable, or dated in the future, counts as never checked."""
    try:
        record = json.loads(raw or "")
    except ValueError:
        return {}
    shows = record.get("shows") if isinstance(record, dict) and record.get("v") == 1 else None
    checks = {}
    for media_id, value in (shows if isinstance(shows, dict) else {}).items():
        if not isinstance(value, dict) or not isinstance(value.get("checkedAt"), str):
            continue
        check = {"checkedAt": value["checkedAt"], "status": _text(value.get("status")),
                 "nextEpisodeAirDate": _text(value.get("nextEpisodeAirDate"))}
        if value.get("missing") is True:
            check["missing"] = True
        if isinstance(value.get("failedAt"), str):
            check["failedAt"] = value["failedAt"]
        if _last_attempt(check) <= now + CLOCK_TOLERANCE_SECONDS:
            checks[media_id] = check
    return checks


def _known_check(own, shared):
    """`knownCheck`: the latest check of any device."""
    if not shared:
        return own
    if own and own["refreshedAt"] >= shared["checkedAt"]:
        latest = {"refreshedAt": own["refreshedAt"], "status": own["status"], "nextEpisodeAirDate": own["nextEpisodeAirDate"]}
    else:
        latest = {"refreshedAt": shared["checkedAt"], "status": shared["status"], "nextEpisodeAirDate": shared["nextEpisodeAirDate"]}
    failed_at = max((own or {}).get("lastFailedAt", ""), shared.get("failedAt", ""))
    if failed_at > latest["refreshedAt"]:
        latest["lastFailedAt"] = failed_at
    return latest


# ------------------------------------------------------------------ the pass (background sync only)

def _playing():
    return HAVE_KODI and xbmc.Player().isPlaying()


def _aborted():
    return HAVE_KODI and xbmc.Monitor().abortRequested()


def _publish(ctx, media_id, item, now):
    """Merges the answer into the complete stored title and publishes it. Returns (merge, episodes no longer listed)."""
    details = ctx.lib.media_details(media_id)
    if details is None:
        raise KeyError("the show left the library")
    answer = show_answer(item)
    merge = merge_show_episodes(media_id, details, answer, _iso(now)[:10])
    not_listed = split_by_listing(details["episodes"], answer)[1]
    if merge["changed"]:
        merged = dict(apply_show_merge(details, merge), updatedAt=_iso(now))
        if write_op_stream_version(ctx.lib.target_op_stream_version()) >= 4:
            # LIB-FMT-11: a switched account's media.upsert carries no playback; the stored files stay as they are.
            merged = dict((k, v) for k, v in merged.items() if k not in PLAYBACK_KEYS)
        ctx.lib.write_op(ctx.api, ctx.key, "media.upsert", {"details": merged})
    return merge, not_listed


def run(ctx, language, count_tickets=None, sleep=time.sleep, clock=time.time, playing=_playing, aborted=_aborted):
    """One pass over the shows that are due, with their texts in `language`. Never raises for the service or the network.
    Returns counts and `stoppedBecause`: done | busy | failures | cancelled | behind | tickets | paused."""
    lib = ctx.lib
    count_tickets = count_tickets or (lambda: core.ticket_store().count())
    summary = {"candidates": 0, "due": 0, "refreshed": 0, "changed": 0, "addedEpisodes": 0, "failed": 0, "stoppedBecause": "done"}

    def finish(why, message):
        summary["stoppedBecause"] = why
        log("[show-refresh] %s %s" % (message, summary))
        return summary

    def cancelled():
        # A wipe removes the state file and the library: nothing may be read or written after it (it would come back).
        return aborted() or core.load_state().get("token") != ctx.token or not lib.exists()

    def must_stop():
        return "cancelled" if cancelled() else "busy" if playing() else None

    def catch_up():
        """Syncs, then says whether this copy may publish a whole title: nothing of ours waits to be uploaded and
        nothing of the server's is missing here."""
        try:
            result = lib.sync(ctx.api, ctx.key)
        except Exception as exc:  # noqa: BLE001 - offline, unpaid or signed out: the next sync reports it
            log("[show-refresh] sync failed: %s" % exc, "warning")
            return False
        return not result.get("empty") and not lib.has_pending() and lib.version() >= int(result["meta"].get("version") or 0)

    def list_shows():
        found = ((row["id"], localized_texts.catalog_id_of(row)) for row in lib.list_shows())
        return [(media_id, catalog_id) for media_id, catalog_id in found if catalog_id]

    def list_due():
        shows = list_shows()
        shared = parse_shared(lib.setting_value(SETTING_KEY), clock())
        due = []
        for media_id, catalog_id in shows:
            check = _known_check(_own.get(media_id), shared.get(media_id))
            reason = due_reason(check, clock())
            if reason:
                due.append((bool(check and check.get("lastFailedAt")), media_id, catalog_id, reason))
        due.sort(key=lambda row: row[0])  # a show whose last attempt failed goes last
        summary.update(candidates=len(shows), due=len(due))
        return shows, [row[1:] for row in due]

    if cancelled():
        return finish("cancelled", "pass put off")
    if localized_texts.lookups_paused_for(clock()) > 0:
        return finish("paused", "pass put off")
    shows, due = list_due()
    if due:
        # Another device may have checked since the last sync: ask the server before spending a lookup.
        stop = must_stop()
        if not stop and not catch_up():
            stop = "cancelled" if cancelled() else "behind"
        if stop:
            return finish(stop, "pass put off")
        shows, due = list_due()
    log("[show-refresh] pass start: %d shows, %d due" % (len(shows), len(due)))

    known = set(media_id for media_id, _ in shows)
    for media_id in [m for m in _own if m not in known]:
        del _own[media_id]
    learned = {}
    consecutive_failures = 0
    for index, (media_id, catalog_id, reason) in enumerate(due):
        if index:
            sleep(REQUEST_GAP_SECONDS)
        stop = must_stop() or ("tickets" if count_tickets() <= localized_texts.TICKET_FLOOR else None)
        if stop:
            if stop == "busy":
                log("[show-refresh] library busy, standing down: %d remaining" % (len(due) - index))
            summary["stoppedBecause"] = stop
            break
        try:
            answer = ctx.metadata.lookup({"op": "details", "type": "tv", "id": catalog_id, "language": language})
            item = answer.get("item") if isinstance(answer, dict) else None
            if not isinstance(item, dict):
                raise ValueError("the details answer holds no title")
            # The whole title is published, so an old copy would put back what another device changed meanwhile.
            behind = not cancelled() and not catch_up()
            stop = must_stop() or ("behind" if behind else None)
            if stop:
                summary["stoppedBecause"] = stop
                break
            merge, not_listed = _publish(ctx, media_id, item, clock())
            checked_at = _iso(clock())
            facts = {"status": _text(item.get("status")), "nextEpisodeAirDate": _text(item.get("nextEpisodeAirDate"))}
            _own[media_id] = dict(facts, refreshedAt=checked_at)
            learned[media_id] = dict(facts, checkedAt=checked_at)
            if not_listed:
                learned[media_id]["missing"] = True
            summary["refreshed"] += 1
            summary["changed"] += 1 if merge["changed"] else 0
            summary["addedEpisodes"] += len(merge["addedEpisodes"])
            consecutive_failures = 0
            log("library.showRefresh %s catalog=%s reason=%s %s added=%d updated=%d not listed=%d" % (
                media_id, catalog_id, reason, facts, len(merge["addedEpisodes"]), len(merge["updatedEpisodes"]), len(not_listed)))
        except NoTicketError:
            summary["stoppedBecause"] = "tickets"
            break
        except Exception as exc:  # noqa: BLE001 - one show's failure is recorded and the pass goes on
            if cancelled():
                summary["stoppedBecause"] = "cancelled"
                break
            summary["failed"] += 1
            failed_at = _iso(clock())
            _own[media_id] = dict(_own.get(media_id) or {"refreshedAt": "", "status": None, "nextEpisodeAirDate": None}, lastFailedAt=failed_at)
            # The service has no page for this show: true for every device. Any other failure is this device's own.
            no_page = isinstance(exc, MetadataRequestError) and exc.status == 404
            log("[show-refresh] show failed: %s catalog=%s no page=%s: %s" % (media_id, catalog_id, no_page, exc), "warning")
            if no_page:
                learned[media_id] = {"checkedAt": "", "status": None, "nextEpisodeAirDate": None, "failedAt": failed_at}
                consecutive_failures = 0
                continue
            if isinstance(exc, MetadataUnavailableError):
                localized_texts.pause_lookups(exc, clock())
                summary["stoppedBecause"] = "paused"
                break
            consecutive_failures += 1
            if consecutive_failures >= MAX_CONSECUTIVE_FAILURES:
                summary["stoppedBecause"] = "failures"
                break

    # One write per pass, over what the other devices recorded meanwhile. A pass that ended early shares what it did.
    if learned and not cancelled():
        if catch_up() and not cancelled():
            checks = parse_shared(lib.setting_value(SETTING_KEY), clock())
            for media_id, check in learned.items():
                stored = checks.get(media_id)
                if stored and _last_attempt(stored) > _last_attempt(check):
                    continue
                # A failed attempt says nothing about the episodes: what the last good one found stays.
                checks[media_id] = dict(stored, failedAt=check["failedAt"]) if stored and check["checkedAt"] == "" else check
            still_there = set(media_id for media_id, _ in list_shows())
            kept = dict((media_id, check) for media_id, check in checks.items() if media_id in still_there)
            lib.write_op(ctx.api, ctx.key, "setting.set", {
                "key": SETTING_KEY, "value": json.dumps({"v": 1, "shows": kept}, separators=(",", ":")), "updatedAt": _iso(clock())})
            log("[show-refresh] checks shared: %d checked, %d shows" % (len(learned), len(kept)))
        else:
            log("[show-refresh] checks not shared: library not caught up (%d checked)" % len(learned))
    return finish(summary["stoppedBecause"], "pass done")
