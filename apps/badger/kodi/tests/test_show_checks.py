"""@req LIB-SHOW-01[badger-kodi] Kodi looks for new episodes of the shows in the library, once a day per airing show.

@test-id kodi-show-checks
@level integration

Why: Chris 2026-12-26: "if so yes all clients can do this". Only the desktop looked for new episodes, so a user who
never opens it never saw them. Kodi's background sync now does, with the rules and the ids of every other Badger app.

Real stores (sqlite, op encryption, the add-on's own sync) on a fake op endpoint with the server's version and lineage
checks; the metadata service is a fake. No Kodi, no network. The rules are checked against vectors the TypeScript
reference generates (tests/gen_show_check_vectors.ts)."""
import json
import os
import shutil
import tempfile
import unittest
import uuid
from unittest import mock

import _path  # noqa: F401
import api as api_module
import core
import library
import localized_texts
import ops_sql
import show_checks
import syncer
from metadata import MetadataRequestError, MetadataUnavailableError, NoTicketError, TicketRejectedError
from test_details import SCHEMA, tv_fixture
from test_library_sync import LineageServer, OfflineApi, seed

TAG = "kodi-show-checks"
VECTORS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "show_check_vectors.json")
KEY = bytes(range(32))
NOW = show_checks._seconds("2026-12-26T12:00:00.000Z")
DAY = 24 * 60 * 60
SHOW = "tv-1"


def phase(msg, *args):
    print("[%s] PHASE %s" % (TAG, msg % args if args else msg))


def load_vectors():
    with open(VECTORS, encoding="utf-8") as f:
        return json.load(f)


def answer(new_episodes=(4,), listed=(1, 2, 3), **extra):
    """The service's answer for the fixture show: season 1 with the `listed` episodes and the new ones."""
    numbers = list(listed) + list(new_episodes)
    return {"item": dict({
        "status": "Returning Series", "nextEpisodeAirDate": "2027-01-02", "totalEpisodes": len(numbers),
        "seasons": [{"seasonNumber": 1, "name": "Season 1", "overview": None, "posterPath": "/s1.jpg",
                     "episodeCount": len(numbers), "airDate": "2008-01-20"}],
        "episodes": [{"seasonNumber": 1, "episodeNumber": n, "name": "Listed %d" % n, "overview": "o%d" % n,
                      "stillPath": None, "airDate": "2008-01-20"} for n in numbers],
    }, **extra)}


class Metadata(object):
    """The metadata service: records the lookups; `answers` is one answer or error for all, or one per catalog id."""

    def __init__(self, answers, on_lookup=None):
        self.answers = answers
        self.on_lookup = on_lookup
        self.calls = []

    def lookup(self, body):
        self.calls.append(body)
        if self.on_lookup:
            self.on_lookup()
        found = self.answers[body["id"]] if isinstance(self.answers, dict) and "item" not in self.answers else self.answers
        if isinstance(found, Exception):
            raise found
        return found


class Device(object):
    """One Kodi: its own library file and its own memory of checks, on the shared account."""

    def __init__(self, test, server, shows):
        self.dir = tempfile.mkdtemp(prefix="sb-show-checks-")
        test.addCleanup(shutil.rmtree, self.dir, True)
        self.lib = library.LibraryStore(self.dir)
        test.addCleanup(self.lib.close)
        conn = self.lib.conn()
        conn.executescript(SCHEMA)
        for details in shows:
            for sql, params in ops_sql.build_op_statements({"type": "media.upsert", "payload": {"details": details}}, lambda: str(uuid.uuid4())):
                conn.execute(sql, params)
        seed(self.lib, version=server.version, stateHash=server.state_hash, snapshotVersion=5, snapshotId="snap")
        self.api = server
        self.key = KEY
        self.token = "tok"
        self.metadata = None

    def shared(self):
        return show_checks.parse_shared(self.lib.setting_value(show_checks.SETTING_KEY), NOW + 365 * DAY)


class Vectors(unittest.TestCase):
    def setUp(self):
        self.vectors = load_vectors()

    def test_the_merge_and_its_ids_match_the_other_apps(self):
        for vector in self.vectors["merge"]:
            with self.subTest(vector["name"]):
                found = show_checks.show_answer(vector["item"])
                merge = show_checks.merge_show_episodes(self.vectors["mediaId"], vector["stored"], found, self.vectors["today"])
                listed, not_listed = show_checks.split_by_listing(vector["stored"]["episodes"], found)
                phase("%s: added=%d updated=%d", vector["name"], len(merge["addedEpisodes"]), len(merge["updatedEpisodes"]))
                self.assertEqual(merge, vector["merge"])
                self.assertEqual([row["id"] for row in listed], vector["listed"])
                self.assertEqual([row["id"] for row in not_listed], vector["notListed"])

    def test_a_show_is_due_on_the_same_days_as_in_the_other_apps(self):
        now = show_checks._seconds(self.vectors["now"])
        for vector in self.vectors["due"]:
            with self.subTest(vector):
                self.assertEqual(show_checks.due_reason(vector["entry"], now), vector["reason"])

    def test_the_shared_record_is_read_like_the_other_apps_do(self):
        now = show_checks._seconds(self.vectors["now"])
        for vector in self.vectors["shared"]:
            with self.subTest(vector):
                self.assertEqual(show_checks.parse_shared(vector["value"], now), vector["checks"])


class Base(unittest.TestCase):
    def setUp(self):
        self.data = tempfile.mkdtemp(prefix="sb-show-checks-state-")
        self.addCleanup(shutil.rmtree, self.data, True)
        patched = mock.patch.dict(os.environ, {"SB_DATA_DIR": self.data})
        patched.start()
        self.addCleanup(patched.stop)
        core.save_state(token="tok")
        show_checks._own.clear()
        self.addCleanup(show_checks._own.clear)
        self.clock = [NOW]
        self.sleeps = []
        self.server = LineageServer(KEY, 5, "h5")

    def device(self, *shows):
        return Device(self, self.server, shows or (tv_fixture(),))

    def check(self, device, answers=None, tickets=500, language="en", **kwargs):
        """One pass on `device`, as a service that just started (its own memory of checks is empty)."""
        show_checks._own.clear()
        return self.check_again(device, answers, tickets, language, **kwargs)

    def check_again(self, device, answers=None, tickets=500, language="en", on_lookup=None, playing=lambda: False):
        device.metadata = Metadata(answers if answers is not None else answer(), on_lookup)
        summary = show_checks.run(device, language, count_tickets=lambda: tickets, sleep=self.sleeps.append,
                                  clock=lambda: self.clock[0], playing=playing, aborted=lambda: False)
        phase("pass: %s lookups=%d posts=%d shared=%s", summary, len(device.metadata.calls), len(self.server.posts), device.shared())
        return summary

    def numbers(self, device, media_id=SHOW):
        return [e["episode_number"] for e in device.lib.episodes(media_id)]

    def ids(self, device, media_id=SHOW):
        return dict((e["episode_number"], e["id"]) for e in device.lib.episodes(media_id))


class Pass(Base):
    def test_a_new_episode_is_added_and_the_files_and_ids_stay(self):
        kodi = self.device()
        before = kodi.lib.media_details(SHOW)
        summary = self.check(kodi, language="fr")
        after = kodi.lib.media_details(SHOW)
        self.assertEqual((summary["stoppedBecause"], summary["addedEpisodes"]), ("done", 1))
        self.assertEqual(kodi.metadata.calls, [{"op": "details", "type": "tv", "id": 1396, "language": "fr"}])
        self.assertEqual(self.numbers(kodi), [1, 2, 3, 4])
        self.assertEqual([self.ids(kodi)[n] for n in (1, 2, 3)], ["ep-1", "ep-2", "ep-3"])
        # The first op this library applies adds the `derivedFromSubtitleId` column, null for every stored track.
        for track in after["subtitleTracks"]:
            self.assertIsNone(track.pop("derivedFromSubtitleId"))
        for kept in ("files", "formats", "audioTracks", "subtitleTracks", "chapters", "skipMarkers", "progressPct", "lastWatchedAt", "addedAt"):
            self.assertEqual(after[kept], before[kept], kept)
        self.assertEqual(kodi.shared(), {SHOW: {
            "checkedAt": "2026-12-26T12:00:00.000Z", "status": "Returning Series", "nextEpisodeAirDate": "2027-01-02"}})

    def test_another_device_receives_it_and_does_not_ask_again_that_day(self):
        kodi, other = self.device(), self.device()
        self.check(kodi)
        self.clock[0] += 3600
        # The other device has not synced yet: it catches up before it spends a lookup.
        summary = self.check(other)
        self.assertEqual(other.metadata.calls, [])
        self.assertEqual((summary["stoppedBecause"], summary["due"]), ("done", 0))
        self.assertEqual(self.ids(other), self.ids(kodi))
        self.clock[0] += DAY
        self.assertEqual(self.check(other, answer((4, 5)))["addedEpisodes"], 1)

    def test_two_devices_adding_the_same_episode_offline_of_each_other_end_with_one(self):
        kodi, other = self.device(), self.device()
        # Neither sees the other's write before its own: both queue theirs, then sync.
        for device in (kodi, other):
            answered = show_checks.show_answer(answer()["item"])
            merge = show_checks.merge_show_episodes(SHOW, device.lib.media_details(SHOW), answered, "2026-12-26")
            merged = dict(show_checks.apply_show_merge(device.lib.media_details(SHOW), merge), updatedAt="2026-12-26T12:00:00.000Z")
            device.lib.write_op(OfflineApi(), KEY, "media.upsert", {"details": merged})
        for device in (kodi, other, kodi):
            device.lib.sync(self.server, KEY)
        phase("kodi=%s other=%s", self.ids(kodi), self.ids(other))
        self.assertEqual(self.numbers(kodi), [1, 2, 3, 4])
        self.assertEqual(self.ids(other), self.ids(kodi))

    def test_an_old_copy_takes_the_newer_edit_before_it_publishes(self):
        kodi = self.device()
        self.server.remote_write({"id": "remote-1", "type": "media.upsert", "createdAt": "2026-12-26T11:00:00.000Z", "payload": {
            "details": dict(tv_fixture(), title="Renamed elsewhere", updatedAt="2026-12-26T11:00:00.000Z")}})
        self.assertEqual(self.check(kodi)["addedEpisodes"], 1)
        self.assertEqual(kodi.lib.media_details(SHOW)["title"], "Renamed elsewhere")

    def test_an_edit_made_during_the_lookup_is_kept(self):
        kodi = self.device()

        def edit():
            self.server.remote_write({"id": "remote-2", "type": "media.upsert", "createdAt": "2026-12-26T11:59:00.000Z", "payload": {
                "details": dict(tv_fixture(), title="Renamed meanwhile", updatedAt="2026-12-26T11:59:00.000Z")}})
        self.assertEqual(self.check(kodi, on_lookup=edit)["addedEpisodes"], 1)
        self.assertEqual(kodi.lib.media_details(SHOW)["title"], "Renamed meanwhile")

    def test_an_account_on_op_stream_4_keeps_its_files_and_versions(self):
        self.server.target = 4
        kodi = self.device()
        before = kodi.lib.media_details(SHOW)
        summary = self.check(kodi)
        after = kodi.lib.media_details(SHOW)
        phase("declared=%s", self.server.declared)
        self.assertEqual((summary["stoppedBecause"], summary["addedEpisodes"]), ("done", 1))
        self.assertEqual(set(self.server.declared), {4})
        self.assertEqual([f["id"] for f in after["formats"]], [f["id"] for f in before["formats"]])
        self.assertEqual(after["files"], before["files"])

    def test_a_missing_episode_is_reported_and_never_removed(self):
        kodi = self.device()
        summary = self.check(kodi, answer((4,), listed=(1, 2)))
        self.assertEqual(summary["addedEpisodes"], 1)
        self.assertEqual(self.numbers(kodi), [1, 2, 3, 4])
        self.assertIs(kodi.shared()[SHOW]["missing"], True)

    def test_a_show_without_a_playable_file_is_checked_too(self):
        kodi = self.device()
        kodi.lib.conn().execute("UPDATE media_items SET has_files = 0")
        self.assertEqual(self.check(kodi)["addedEpisodes"], 1)
        self.assertIn(SHOW, kodi.shared())

    def test_an_ended_show_is_asked_once_and_never_again(self):
        kodi = self.device()
        self.check(kodi, answer((), status="Ended", nextEpisodeAirDate=None))
        self.clock[0] += 30 * DAY
        self.check(kodi)
        self.assertEqual(kodi.metadata.calls, [])


class StopsAndFailures(Base):
    def shows(self, count):
        shows = []
        for n in range(count):
            raw = json.dumps(tv_fixture()).replace('"tv-1"', '"tv-%d"' % n)
            for own in ("ep-", "file-", "fmt-", "season-", "sub-", "aud-", "role-", "sk-", "ch-", "e1c", "e2c"):
                raw = raw.replace('"%s' % own, '"s%d-%s' % (n, own))
            shows.append(dict(json.loads(raw), catalogId=2000 + n))
        return shows

    def test_nothing_is_asked_while_something_plays(self):
        kodi = self.device()
        summary = self.check(kodi, playing=lambda: True)
        self.assertEqual((summary["stoppedBecause"], kodi.metadata.calls, kodi.shared()), ("busy", [], {}))

    def test_playback_starting_during_the_lookup_drops_the_answer(self):
        kodi, playing = self.device(), []
        summary = self.check(kodi, on_lookup=lambda: playing.append(1), playing=lambda: bool(playing))
        self.assertEqual((summary["stoppedBecause"], self.numbers(kodi)), ("busy", [1, 2, 3]))

    def test_a_sign_out_during_the_lookup_writes_nothing_and_brings_no_library_back(self):
        kodi = self.device()

        def wipe():
            kodi.lib.wipe()
            os.remove(os.path.join(self.data, core.STATE_FILE))
        device_path = kodi.lib.db_path
        kodi.metadata = Metadata(answer(), wipe)
        summary = show_checks.run(kodi, "en", count_tickets=lambda: 500, sleep=self.sleeps.append,
                                  clock=lambda: NOW, playing=lambda: False, aborted=lambda: False)
        phase("after wipe: %s posts=%d", summary, len(self.server.posts))
        self.assertEqual(summary["stoppedBecause"], "cancelled")
        self.assertFalse(os.path.exists(device_path))
        self.assertEqual(self.server.posts, [])

    def test_an_unreachable_or_unpaid_account_spends_no_lookup(self):
        for error in (OSError("offline"), api_module.UnpaidError(402, {"error": "payment_required"})):
            with self.subTest(error):
                kodi = self.device()
                with mock.patch.object(self.server, "library_meta", side_effect=error):
                    summary = self.check(kodi)
                self.assertEqual((summary["stoppedBecause"], kodi.metadata.calls), ("behind", []))

    def test_a_refused_upload_stops_the_pass_and_shares_nothing(self):
        kodi = self.device(*self.shows(3))
        with mock.patch.object(self.server, "post_op", side_effect=api_module.ApiError(413, {"error": "quota_exceeded"})):
            summary = self.check(kodi)
        self.assertEqual(summary["stoppedBecause"], "behind")
        self.assertLessEqual(len(kodi.metadata.calls), 2)
        self.assertEqual(kodi.shared(), {})

    def test_three_failures_in_a_row_stop_the_pass_and_stay_on_this_device(self):
        kodi = self.device(*self.shows(5))
        summary = self.check(kodi, TicketRejectedError("refused"))
        self.assertEqual((summary["stoppedBecause"], summary["failed"], len(kodi.metadata.calls)), ("failures", 3, 3))
        self.assertEqual(kodi.shared(), {})
        # The same day only the two shows that were never asked are tried.
        summary = self.check_again(kodi)
        self.assertEqual((summary["due"], summary["refreshed"], self.sleeps[-1]), (2, 2, show_checks.REQUEST_GAP_SECONDS))

    def test_a_show_the_service_does_not_know_is_shared_as_failed(self):
        kodi = self.device(*self.shows(2))
        summary = self.check(kodi, {2000: MetadataRequestError(404), 2001: answer()})
        self.assertEqual((summary["failed"], summary["refreshed"]), (1, 1))
        self.assertEqual(kodi.shared()["tv-0"]["failedAt"], "2026-12-26T12:00:00.000Z")
        self.clock[0] += 3600
        self.check(kodi)
        self.assertEqual(kodi.metadata.calls, [])

    def test_the_service_asking_for_a_pause_holds_the_next_pass_too(self):
        kodi = self.device(*self.shows(2))
        self.assertEqual(self.check(kodi, MetadataUnavailableError(503, retry_after=600))["stoppedBecause"], "paused")
        self.clock[0] += 300
        self.assertEqual((self.check(kodi)["stoppedBecause"], kodi.metadata.calls), ("paused", []))
        self.assertEqual(localized_texts.lookups_paused_for(self.clock[0]), 300)
        self.clock[0] += 301
        self.assertEqual(self.check(kodi)["refreshed"], 2)

    def test_the_last_tickets_are_left_for_other_lookups(self):
        kodi = self.device()
        self.assertEqual((self.check(kodi, tickets=localized_texts.TICKET_FLOOR)["stoppedBecause"], kodi.metadata.calls), ("tickets", []))
        summary = self.check(kodi, NoTicketError("empty"))
        self.assertEqual((summary["stoppedBecause"], summary["failed"]), ("tickets", 0))


class BackgroundSync(Base):
    def sync(self, me, ran=None, interactive=False, refresh_texts=None):
        kodi = self.device()
        kodi.signed_in = True
        kodi.metadata = Metadata(answer())
        kodi.lib.viewing_paused = False
        with mock.patch.object(syncer, "refresh_access", return_value=me), \
                mock.patch.object(syncer, "follow_profile", return_value=(True, "")), \
                mock.patch.object(syncer, "get_prop", return_value=""), \
                mock.patch.object(syncer, "get_setting", return_value="true"), \
                mock.patch.object(localized_texts, "kodi_language", return_value="nl"), \
                mock.patch.object(localized_texts, "refresh", return_value={"written": 0}) as texts, \
                mock.patch.object(syncer, "export_after_sync") as exported, \
                mock.patch.object(show_checks, "run", return_value=ran or {"stoppedBecause": "done", "changed": 1}) as run:
            result = syncer.run_sync(kodi, interactive)
        phase("me=%s -> %s checks=%s texts=%d", me, result, run.call_args_list, texts.call_count)
        return result, [call.args[1] for call in run.call_args_list], texts, exported

    def test_it_asks_in_the_account_language_and_exports_what_it_added(self):
        result, languages, _, exported = self.sync({"state": "paid", "uiLanguage": "fr"})
        self.assertEqual((result[0], languages), (True, ["fr"]))
        self.assertIs(exported.call_args.kwargs["force"], True)

    def test_an_account_that_never_chose_a_language_uses_kodis(self):
        self.assertEqual(self.sync({"state": "paid", "uiLanguage": None})[1], ["nl"])

    def test_no_check_when_the_account_could_not_be_read_or_the_sync_is_manual(self):
        self.assertEqual(self.sync(None)[1], [])
        self.assertEqual(self.sync({"state": "paid"}, interactive=True)[1], [])

    def test_a_sign_out_during_the_check_ends_the_sync_there(self):
        result, _, texts, exported = self.sync({"state": "paid"}, ran={"stoppedBecause": "cancelled", "changed": 1})
        self.assertEqual((result, texts.call_count, exported.call_count), ((False, ""), 0, 0))

    def test_the_account_language_is_read_from_the_account(self):
        client = api_module.ApiClient("https://api.example", token="t")
        for user in ({"uiLanguage": "de"}, {"preferences": {"uiLanguage": "de"}}):
            with mock.patch.object(client, "request_json", return_value={"user": user}):
                self.assertEqual(client.me()["uiLanguage"], "de")


if __name__ == "__main__":
    unittest.main()
