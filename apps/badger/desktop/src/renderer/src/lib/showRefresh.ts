import type { NotListedSighting, ShowCheckEntry, ShowCheckState } from "@space/metadata-client";
import type { EpisodeMoveSuggestion, MediaDetails, ShowEpisodeNotListed, ShowEpisodeSlot } from "@/lib/libraryDb";

/**
 * The desktop's own part of the check for new episodes (LIB-SHOW-01, `runShowCheckPass` in `@space/metadata-client`):
 * what it asks the user about. Every client runs the check and none removes anything; only the desktop asks.
 *
 * LIB-SHOW-02: episodes the catalog provably stopped listing are remembered per show (`notListed`), and
 * `pendingShowDelistings` offers them to the user once two of this desktop's checks a day apart both missed them.
 * LIB-SHOW-04: an episode the user has a file for is never offered for removal; it carries the move the latest check
 * suggests for it, offered after the same two-check proof, and a "No" is remembered like "Keep".
 * Both live in this machine's `localStorage`, under `SHOW_REFRESH_STATE_KEY`.
 */

/** LIB-SHOW-02: an episode is offered for removal only once two checks this far apart both missed it. */
export const SHOW_DELISTING_CONFIRM_MS = 24 * 60 * 60 * 1000;
export const SHOW_REFRESH_STATE_KEY = "sf.showRefresh.v1";

const parseSlot = (value: unknown): ShowEpisodeSlot | null => {
  if (!value || typeof value !== "object") return null;
  const s = value as Record<string, unknown>;
  if (typeof s.id !== "string" || typeof s.seasonNumber !== "number" || typeof s.episodeNumber !== "number") return null;
  return { id: s.id, seasonNumber: s.seasonNumber, episodeNumber: s.episodeNumber, title: typeof s.title === "string" ? s.title : "" };
};

/** A stored suggestion; anything unreadable falls back to keep-or-pick-by-hand, never to a move. */
export const parseMoveSuggestion = (value: unknown): EpisodeMoveSuggestion => {
  if (!value || typeof value !== "object") return { kind: "none" };
  const s = value as Record<string, unknown>;
  if (s.kind === "move") {
    const target = parseSlot(s.target);
    if (target) return { kind: "move", target };
  }
  if (s.kind === "merged") {
    const into = parseSlot(s.into);
    const partIds = Array.isArray(s.partIds) ? s.partIds.filter((id): id is string => typeof id === "string") : [];
    if (into && partIds.length > 1) return { kind: "merged", into, partIds };
  }
  return { kind: "none" };
};

const parseNotListed = (value: unknown): Record<string, NotListedSighting> | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, NotListedSighting> = {};
  for (const [episodeId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    if (
      typeof s.seasonNumber !== "number" ||
      typeof s.episodeNumber !== "number" ||
      typeof s.title !== "string" ||
      typeof s.firstSeenAt !== "string" ||
      typeof s.lastSeenAt !== "string"
    ) {
      continue;
    }
    out[episodeId] = {
      seasonNumber: s.seasonNumber,
      episodeNumber: s.episodeNumber,
      title: s.title,
      firstSeenAt: s.firstSeenAt,
      lastSeenAt: s.lastSeenAt,
      ...("move" in s ? { move: parseMoveSuggestion(s.move) } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

export const parseShowRefreshState = (raw: string | null): ShowCheckState => {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const state: ShowCheckState = {};
    for (const [mediaId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as Record<string, unknown>;
      if (typeof entry.refreshedAt !== "string") continue;
      const notListed = parseNotListed(entry.notListed);
      const declined = Array.isArray(entry.declined) ? entry.declined.filter((id): id is string => typeof id === "string") : [];
      state[mediaId] = {
        refreshedAt: entry.refreshedAt,
        status: typeof entry.status === "string" ? entry.status : null,
        nextEpisodeAirDate: typeof entry.nextEpisodeAirDate === "string" ? entry.nextEpisodeAirDate : null,
        ...(typeof entry.lastFailedAt === "string" ? { lastFailedAt: entry.lastFailedAt } : {}),
        ...(notListed ? { notListed } : {}),
        ...(declined.length > 0 ? { declined } : {}),
      };
    }
    return state;
  } catch {
    return {};
  }
};

/** A delisted episode with a file and the move suggested for it (LIB-SHOW-04). */
export type ShowEpisodeMoveOffer = ShowEpisodeSlot & { move: EpisodeMoveSuggestion };

/** Per show: file-less episodes to offer for removal (LIB-SHOW-02) and episodes with a file to suggest a move for (LIB-SHOW-04). */
export type ShowDelisting = { mediaId: string; episodes: ShowEpisodeNotListed[]; moves: ShowEpisodeMoveOffer[] };

/** LIB-SHOW-02/04: what to ask about, per show: missing on two checks a day apart and not kept. */
export const pendingShowDelistings = (state: ShowCheckState): ShowDelisting[] => {
  const pending: ShowDelisting[] = [];
  for (const [mediaId, entry] of Object.entries(state)) {
    const declined = new Set(entry.declined ?? []);
    const confirmed = Object.entries(entry.notListed ?? {})
      .filter(([episodeId, sighting]) => {
        if (declined.has(episodeId)) return false;
        const span = Date.parse(sighting.lastSeenAt) - Date.parse(sighting.firstSeenAt);
        return Number.isFinite(span) && span >= SHOW_DELISTING_CONFIRM_MS;
      })
      .sort(([, a], [, b]) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
    const slot = (id: string, sighting: NotListedSighting): ShowEpisodeSlot => ({
      id,
      seasonNumber: sighting.seasonNumber,
      episodeNumber: sighting.episodeNumber,
      title: sighting.title,
    });
    const episodes = confirmed.filter(([, sighting]) => !sighting.move).map(([id, sighting]) => slot(id, sighting));
    const moves = confirmed
      .filter(([, sighting]) => sighting.move)
      .map(([id, sighting]) => ({ ...slot(id, sighting), move: sighting.move! }));
    if (episodes.length > 0 || moves.length > 0) pending.push({ mediaId, episodes, moves });
  }
  return pending;
};

/**
 * LIB-SHOW-04 pick-by-hand list: the show's episodes that have no file and that the catalog still lists (not one of
 * `notListedIds`), in season order. A move never adds a file to an episode that has one.
 */
export const episodeMoveChoices = (
  details: Pick<MediaDetails, "episodes" | "files">,
  notListedIds: ReadonlySet<string>
): ShowEpisodeSlot[] => {
  const withFile = new Set(
    details.files.filter((file) => file.season != null && file.episode != null).map((file) => `${file.season}:${file.episode}`)
  );
  return details.episodes
    .filter((episode) => !notListedIds.has(episode.id) && !withFile.has(`${episode.seasonNumber}:${episode.episodeNumber}`))
    .map((episode) => ({ id: episode.id, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, title: episode.name }))
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
};

/**
 * Records the user's answer: "removed" (LIB-SHOW-02) and "moved" (LIB-SHOW-04) forget the sightings; "kept"
 * ("Keep", or "No" to a move) means the episodes are not offered again while they stay missing.
 */
export const resolveShowDelisting = (
  state: ShowCheckState,
  mediaId: string,
  episodeIds: string[],
  decision: "removed" | "moved" | "kept"
): ShowCheckState => {
  const entry = state[mediaId];
  if (!entry) return state;
  const next: ShowCheckEntry = { ...entry };
  if (decision === "removed" || decision === "moved") {
    const remaining = Object.fromEntries(Object.entries(entry.notListed ?? {}).filter(([id]) => !episodeIds.includes(id)));
    if (Object.keys(remaining).length > 0) next.notListed = remaining;
    else delete next.notListed;
  } else {
    next.declined = [...new Set([...(entry.declined ?? []), ...episodeIds])];
  }
  return { ...state, [mediaId]: next };
};
