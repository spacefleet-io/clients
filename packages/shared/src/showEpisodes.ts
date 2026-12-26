// LIB-SHOW-01 / LIB-SHOW-02: merging a show's season and episode lists, as the metadata service answers them, into the
// stored ones. Every client that checks for new episodes uses these rules (Kodi has the same ones in
// `show_checks.py`, held to these by `apps/badger/kodi/tests/show_check_vectors.json`). Pure: each caller reads and writes its own store.
import { sha1 } from "@noble/hashes/legacy.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { TitleDetails, TitleEpisode, TitleSeason } from "./api";
import type { MediaEpisode, MediaSeason, ShowEpisodeRefreshResult } from "./libraryTypes";

/** The part of a title answer the merge reads. */
export type ShowAnswer = { seasons: TitleSeason[]; episodes: TitleEpisode[]; totalEpisodes: number | null };

/** Fixed forever: every id derived below depends on it, in every client. */
const EPISODE_ID_NAMESPACE = hexToBytes("6f1d3c1c5b0e4c539a5e8c1f2f7d6b42");

/** UUID version 5 (RFC 9562): Python's `uuid.uuid5` gives the same. */
const uuidV5 = (name: string) => {
  const bytes = sha1(concatBytes(EPISODE_ID_NAMESPACE, utf8ToBytes(name))).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/**
 * The id of a new row, the same on every device that adds it: two devices that find an episode before they sync
 * publish one id, so watched state and resume points stay attached. A row that kept its id when it moved to another
 * slot (LIB-SHOW-04) may already hold the slot's id: the next free one is taken then.
 */
const derivedId = (name: string, taken: ReadonlySet<string>) => {
  let id = uuidV5(name);
  for (let next = 2; taken.has(id); next += 1) id = uuidV5(`${name}:${next}`);
  return id;
};

const finite = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** The answer with every field in place: a service or cache may leave some out. */
export const showAnswer = (item: Partial<Pick<TitleDetails, "seasons" | "episodes" | "totalEpisodes">>): ShowAnswer => {
  const total = Number(item.totalEpisodes);
  return {
    seasons: (Array.isArray(item.seasons) ? item.seasons : []).map((season) => ({
      seasonNumber: finite(season.seasonNumber),
      name: season.name ?? "",
      overview: season.overview ?? null,
      posterPath: season.posterPath ?? null,
      episodeCount: finite(season.episodeCount),
      airDate: season.airDate ?? null,
    })),
    episodes: (Array.isArray(item.episodes) ? item.episodes : []).map((episode) => ({
      seasonNumber: finite(episode.seasonNumber),
      episodeNumber: finite(episode.episodeNumber),
      name: episode.name ?? "",
      overview: episode.overview ?? null,
      stillPath: episode.stillPath ?? null,
      airDate: episode.airDate ?? null,
    })),
    totalEpisodes: Number.isFinite(total) && total > 0 ? total : null,
  };
};

export type ShowMerge = {
  addedSeasons: MediaSeason[];
  updatedSeasons: MediaSeason[];
  addedEpisodes: MediaEpisode[];
  updatedEpisodes: MediaEpisode[];
  /** The new episode total, or null when it stays. */
  totalEpisodes: number | null;
  changed: boolean;
};

const slotKey = (row: { seasonNumber: number; episodeNumber: number }) => `${row.seasonNumber}:${row.episodeNumber}`;

const firstBy = <T, K>(rows: readonly T[], keyOf: (row: T) => K) => {
  const map = new Map<K, T>();
  for (const row of rows) if (!map.has(keyOf(row))) map.set(keyOf(row), row);
  return map;
};

/**
 * What the answer adds to and changes in the stored lists. A stored row keeps its id and nothing is ever dropped: an
 * episode or season missing from the answer is not proof it is gone (`splitByListing`).
 * `ingest` takes every field the answer filled in. `refresh` (the background check, the Restore follow-up) always
 * updates air dates and episode counts, replaces an episode's name, overview and still only while the episode is
 * provisional (our own `Episode N` placeholder or an empty title, or an air date today or later), and otherwise only
 * fills fields stored empty. An empty answered value never blanks a stored one.
 */
export const mergeShowEpisodes = (input: {
  mediaId: string;
  stored: { seasons: readonly MediaSeason[]; episodes: readonly MediaEpisode[]; totalEpisodes: number | null };
  answer: ShowAnswer;
  mode: "ingest" | "refresh";
  /** `YYYY-MM-DD`, UTC. */
  today: string;
}): ShowMerge => {
  const { mediaId, stored, answer, mode, today } = input;

  const addedEpisodes: MediaEpisode[] = [];
  const updatedEpisodes: MediaEpisode[] = [];
  const episodeIds = new Set(stored.episodes.map((row) => row.id));
  const storedEpisodes = firstBy(stored.episodes, slotKey);
  for (const [key, episode] of firstBy(answer.episodes, slotKey)) {
    const row = storedEpisodes.get(key);
    if (!row) {
      const id = derivedId(`episode:${mediaId}:${key}`, episodeIds);
      episodeIds.add(id);
      addedEpisodes.push({ id, ...episode });
      continue;
    }
    const provisional =
      mode === "ingest" ||
      !row.name ||
      row.name === `Episode ${row.episodeNumber}` ||
      (row.airDate !== null && row.airDate >= today);
    const airDate = episode.airDate ?? row.airDate;
    const next: MediaEpisode = provisional
      ? {
          ...row,
          name: episode.name || row.name,
          overview: episode.overview ?? row.overview,
          stillPath: episode.stillPath ?? row.stillPath,
          airDate,
        }
      : { ...row, overview: row.overview ?? episode.overview, stillPath: row.stillPath ?? episode.stillPath, airDate };
    if (
      next.name !== row.name ||
      next.overview !== row.overview ||
      next.stillPath !== row.stillPath ||
      next.airDate !== row.airDate
    ) {
      updatedEpisodes.push(next);
    }
  }

  const addedSeasons: MediaSeason[] = [];
  const updatedSeasons: MediaSeason[] = [];
  const seasonIds = new Set(stored.seasons.map((row) => row.id));
  const storedSeasons = firstBy(stored.seasons, (row) => row.seasonNumber);
  for (const [seasonNumber, season] of firstBy(answer.seasons, (row) => row.seasonNumber)) {
    const row = storedSeasons.get(seasonNumber);
    if (!row) {
      const id = derivedId(`season:${mediaId}:${seasonNumber}`, seasonIds);
      seasonIds.add(id);
      addedSeasons.push({ id, ...season });
      continue;
    }
    const { episodeCount } = season;
    const airDate = season.airDate ?? row.airDate;
    const next: MediaSeason =
      mode === "ingest"
        ? {
            ...row,
            name: season.name || row.name,
            overview: season.overview ?? row.overview,
            posterPath: season.posterPath ?? row.posterPath,
            episodeCount,
            airDate,
          }
        : {
            ...row,
            name: row.name || season.name,
            overview: row.overview ?? season.overview,
            posterPath: row.posterPath ?? season.posterPath,
            episodeCount,
            airDate,
          };
    if (
      next.name !== row.name ||
      next.overview !== row.overview ||
      next.posterPath !== row.posterPath ||
      next.episodeCount !== row.episodeCount ||
      next.airDate !== row.airDate
    ) {
      updatedSeasons.push(next);
    }
  }

  const totalEpisodes = answer.totalEpisodes !== null && answer.totalEpisodes !== Number(stored.totalEpisodes) ? answer.totalEpisodes : null;
  return {
    addedSeasons,
    updatedSeasons,
    addedEpisodes,
    updatedEpisodes,
    totalEpisodes,
    changed: totalEpisodes !== null || addedSeasons.length + updatedSeasons.length + addedEpisodes.length + updatedEpisodes.length > 0,
  };
};

/** The stored lists with the merge applied, in season and episode order. */
export const applyShowMerge = <T extends { seasons: MediaSeason[]; episodes: MediaEpisode[]; totalEpisodes: number | null }>(
  stored: T,
  merge: ShowMerge
): T => {
  const seasons = new Map(merge.updatedSeasons.map((row) => [row.id, row]));
  const episodes = new Map(merge.updatedEpisodes.map((row) => [row.id, row]));
  return {
    ...stored,
    totalEpisodes: merge.totalEpisodes ?? stored.totalEpisodes,
    seasons: [...stored.seasons.map((row) => seasons.get(row.id) ?? row), ...merge.addedSeasons].sort(
      (a, b) => a.seasonNumber - b.seasonNumber
    ),
    episodes: [...stored.episodes.map((row) => episodes.get(row.id) ?? row), ...merge.addedEpisodes].sort(
      (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
    ),
  };
};

/**
 * LIB-SHOW-02 / LIB-SHOW-04: which stored episodes the answer provably no longer lists, and which it lists. The
 * service drops episodes whose name is empty in the asked language and a failed season fetch comes back empty, so an
 * episode only counts when its season is in the answer with exactly as many episodes as the season's own count: then
 * the season's list is complete. A season missing from the answer proves nothing.
 */
export const splitByListing = <T extends { seasonNumber: number; episodeNumber: number }>(
  stored: readonly T[],
  answer: Pick<ShowAnswer, "seasons" | "episodes">
): { listed: T[]; notListed: T[] } => {
  const answered = new Map<number, Set<number>>();
  for (const episode of answer.episodes) {
    const numbers = answered.get(episode.seasonNumber) ?? new Set<number>();
    numbers.add(episode.episodeNumber);
    answered.set(episode.seasonNumber, numbers);
  }
  const complete = new Set(
    answer.seasons
      .filter((season) => season.episodeCount > 0 && answered.get(season.seasonNumber)?.size === season.episodeCount)
      .map((season) => season.seasonNumber)
  );
  const isListed = (row: T) => answered.get(row.seasonNumber)?.has(row.episodeNumber) === true;
  return {
    listed: stored.filter(isListed),
    notListed: stored.filter((row) => complete.has(row.seasonNumber) && !isListed(row)),
  };
};

/** What the check found in one show, on a client that only adds: moves and removals are the desktop's to suggest. */
export const showRefreshResult = (
  stored: { episodes: MediaEpisode[] },
  answer: ShowAnswer,
  merge: ShowMerge
): ShowEpisodeRefreshResult => ({
  changed: merge.changed,
  addedSeasons: merge.addedSeasons.length,
  updatedSeasons: merge.updatedSeasons.length,
  addedEpisodes: merge.addedEpisodes.length,
  updatedEpisodes: merge.updatedEpisodes.length,
  notListed: splitByListing(stored.episodes, answer).notListed.map((row) => ({
    id: row.id,
    seasonNumber: row.seasonNumber,
    episodeNumber: row.episodeNumber,
    title: row.name,
  })),
});
