// Generates tests/show_check_vectors.json from the TypeScript rules of the check for new episodes (LIB-SHOW-01):
// `@space/shared/showEpisodes` (the merge, the derived ids) and `@space/metadata-client` (when a show is due).
// The Kodi add-on (tests/test_show_checks.py) and the rules themselves (packages/metadata-client/tests/showCheckVectors.test.ts)
// are checked against them, so Kodi and the other apps give a new episode the same id and check on the same days.
// Run from the repo root: bun apps/badger/kodi/tests/gen_show_check_vectors.ts
import { writeFileSync } from "node:fs";
import { mergeShowEpisodes, showAnswer, splitByListing } from "../../../../packages/shared/src/showEpisodes";
import { parseSharedShowChecks, showCheckDueReason, type ShowCheckEntry } from "../../../../packages/metadata-client/src/showChecks";

const season = (id: string, seasonNumber: number, episodeCount: number, extra = {}) => ({
  id, seasonNumber, name: `Saison ${seasonNumber}`, overview: null, posterPath: null, episodeCount, airDate: null, ...extra,
});
const episode = (id: string, seasonNumber: number, episodeNumber: number, extra = {}) => ({
  id, seasonNumber, episodeNumber, name: "L'hiver", overview: "Vu.", stillPath: "/s.jpg", airDate: "2024-01-01", ...extra,
});
/** An answer row: a stored one without its id. */
const answered = <T extends { id: string }>({ id: _id, ...row }: T) => row;

const mediaId = "8f0e7a52-5b8e-4a53-9a30-0f6f3c1f7d11";
// The id an added S1E2 gets, found by running the merge once: a moved episode may already hold it.
const takenId = mergeShowEpisodes({
  mediaId,
  stored: { seasons: [], episodes: [], totalEpisodes: null },
  answer: showAnswer({ episodes: [answered(episode("", 1, 2))] }),
  mode: "refresh",
  today: "2026-12-26",
}).addedEpisodes[0]!.id;

const mergeInputs = [
  {
    name: "adds a season and its episodes to an empty show",
    stored: { seasons: [], episodes: [], totalEpisodes: null },
    item: { totalEpisodes: 2, seasons: [answered(season("", 1, 2))], episodes: [answered(episode("", 1, 1)), answered(episode("", 1, 2, { name: "Été — « fin »" }))] },
  },
  {
    name: "keeps stored rows and fills only what they lack",
    stored: {
      seasons: [season("s1", 1, 1)],
      episodes: [
        episode("aired", 1, 1),
        episode("empty", 1, 2, { overview: null, stillPath: null }),
        episode("placeholder", 1, 3, { name: "Episode 3" }),
        episode("today", 1, 4, { airDate: "2026-12-26" }),
        episode("untitled", 1, 5, { name: "" }),
      ],
      totalEpisodes: 5,
    },
    item: {
      totalEpisodes: 6,
      seasons: [answered(season("", 1, 6, { name: "Season 1", overview: "New", posterPath: "/p.jpg", airDate: "2024-01-01" }))],
      episodes: [1, 2, 3, 4, 5, 6].map((number) =>
        answered(episode("", 1, number, { name: `New ${number}`, overview: `Text ${number}`, stillPath: `/new${number}.jpg`, airDate: "2024-02-02" }))
      ),
    },
  },
  {
    name: "an answer without texts, dates or total blanks nothing",
    stored: { seasons: [season("s1", 1, 1, { overview: "S", airDate: "2024-01-01" })], episodes: [episode("e1", 1, 1, { airDate: "2027-01-01" })], totalEpisodes: 1 },
    item: {
      totalEpisodes: null,
      seasons: [answered(season("", 1, 1, { name: "" }))],
      episodes: [answered(episode("", 1, 1, { name: "", overview: null, stillPath: null, airDate: null }))],
    },
  },
  {
    name: "takes the next id when a moved episode holds the slot's own",
    stored: { seasons: [season("s0", 0, 1)], episodes: [episode(takenId, 0, 1)], totalEpisodes: 1 },
    item: { totalEpisodes: 1, seasons: [], episodes: [answered(episode("", 1, 2))] },
  },
  {
    name: "tells which stored episodes a complete season no longer lists",
    stored: {
      seasons: [season("s1", 1, 3), season("s2", 2, 2)],
      episodes: [episode("kept", 1, 1), episode("gone", 1, 3), episode("unproven", 2, 2), episode("absent-season", 3, 1)],
      totalEpisodes: 4,
    },
    item: {
      totalEpisodes: 4,
      seasons: [answered(season("", 1, 2)), answered(season("", 2, 2))],
      episodes: [answered(episode("", 1, 1)), answered(episode("", 1, 2)), answered(episode("", 2, 1))],
    },
  },
];

const now = "2026-12-26T12:00:00.000Z";
const airing = (refreshedAt: string, nextEpisodeAirDate: string | null = null, extra: Partial<ShowCheckEntry> = {}): ShowCheckEntry => ({
  refreshedAt, status: "Returning Series", nextEpisodeAirDate, ...extra,
});
const dueInputs: (ShowCheckEntry | null)[] = [
  null,
  airing("2026-12-26T11:00:00.000Z"),
  airing("2026-12-25T12:00:00.000Z"),
  airing("2026-12-25T12:00:00.001Z"),
  airing("2026-12-25T23:00:00.000Z", "2026-12-26"),
  airing("2026-12-26T01:00:00.000Z", "2026-12-26"),
  airing("garbage"),
  airing("2025-01-01T00:00:00.000Z", null, { status: "Ended" }),
  airing("2025-01-01T00:00:00.000Z", null, { status: " CANCELED" }),
  airing("", null, { lastFailedAt: "2026-12-26T00:00:00.000Z" }),
  airing("", null, { lastFailedAt: "2026-12-25T12:00:00.000Z" }),
  airing("2026-12-20T00:00:00.000Z", null, { lastFailedAt: "2026-12-26T00:00:00.000Z" }),
];

const check = { checkedAt: "2026-12-26T10:00:00.000Z", status: "Returning Series", nextEpisodeAirDate: "2027-01-02" };
const sharedInputs = [
  "",
  "{",
  "null",
  "[]",
  '{"v":2,"shows":{}}',
  '{"v":1,"shows":[]}',
  JSON.stringify({
    v: 1,
    shows: {
      good: check,
      missing: { ...check, missing: true },
      failed: { ...check, failedAt: "2026-12-26T11:00:00.000Z" },
      future: { ...check, checkedAt: "2027-01-26T10:00:00.000Z" },
      soon: { ...check, checkedAt: "2026-12-26T13:00:00.000Z" },
      odd: { checkedAt: "garbage", status: 3, missing: "yes", failedAt: 4 },
      unreadable: "nope",
      undated: { status: "Ended" },
    },
  }),
];

writeFileSync(
  new URL("./show_check_vectors.json", import.meta.url),
  JSON.stringify(
    {
      today: "2026-12-26",
      now,
      mediaId,
      merge: mergeInputs.map(({ name, stored, item }) => {
        const answer = showAnswer(item);
        const { listed, notListed } = splitByListing(stored.episodes, answer);
        return {
          name,
          stored,
          item,
          merge: mergeShowEpisodes({ mediaId, stored, answer, mode: "refresh", today: "2026-12-26" }),
          listed: listed.map((row) => row.id),
          notListed: notListed.map((row) => row.id),
        };
      }),
      due: dueInputs.map((entry) => ({ entry, reason: showCheckDueReason(entry ?? undefined, Date.parse(now)) })),
      shared: sharedInputs.map((value) => ({ value, checks: parseSharedShowChecks(value, Date.parse(now)) })),
    },
    null,
    2
  ) + "\n"
);
