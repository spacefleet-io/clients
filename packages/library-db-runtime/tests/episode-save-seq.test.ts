/**
 * @level integration (real-engine, bun:sqlite, full LibraryDb)
 * @req PLAY-RESUME-03[badger-desktop]
 *
 * Every episode save desktop writes carries the show's save order: `seq` one more than the highest synced save of the
 * show's episodes in the active profile (another profile's saves do not count), and this app's `writer` id.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { EPISODE_SAVE_WRITER, parseEpisodeResumeValue } from "@space/shared/playbackResume";
import { scopedEpisodeResumeKey, type ViewingScope } from "@space/shared/profileViewing";
import { LibraryDb } from "../src/libraryDb";

type QueuedOp = { type: string; payload: Record<string, unknown> };
const pendingOps = (db: LibraryDb) => (db as unknown as { pendingOps: QueuedOp[] }).pendingOps;

let root = "";
let originalFetch: typeof globalThis.fetch | null = null;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response("{}", { status: 503 })) as unknown as typeof globalThis.fetch;
  root = mkdtempSync(join(tmpdir(), "sf-episode-save-seq-"));
  process.env.SF_USER_DATA_PATH = root;
});

afterEach(() => {
  if (originalFetch) globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const KID = { id: "kid-uuid", isMain: false };
const KID_SCOPE: ViewingScope = { profileId: KID.id, prefix: `p:${KID.id}:` };

it("@req PLAY-RESUME-03[badger-desktop] each episode save of a show takes the next seq and this app's writer", async () => {
  const db = await LibraryDb.openLocal("token-seq", "key");
  db.setSyncEnabled(true);
  const show = await db.addMediaFromCatalog({
    id: 51_001,
    type: "tv",
    title: "Show",
    originalTitle: null,
    originalLanguage: "en",
    overview: null,
    year: "2020",
    rating: null,
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [],
    trailers: [],
    seasons: [],
    episodes: Array.from({ length: 3 }, (_, i) => ({
      seasonNumber: 1,
      episodeNumber: i + 1,
      airDate: `2020-01-0${i + 1}`,
      name: `E${i + 1}`,
      overview: null,
      stillPath: null,
    })),
    totalEpisodes: 3,
  } as unknown as Parameters<LibraryDb["addMediaFromCatalog"]>[0]);
  const [e1, e2, e3] = (db.getMediaDetails(show)?.episodes ?? []).sort((a, b) => a.episodeNumber - b.episodeNumber).map((e) => String(e.id));
  const saved = (key: string) => parseEpisodeResumeValue(String(pendingOps(db).filter((op) => op.payload.key === key).at(-1)?.payload.value));

  db.setActiveProfile({ id: "main-uuid", isMain: true });
  await db.setProgress(show, 30, e2, { positionSeconds: 300, durationSeconds: 1000 });
  await db.setProgress(show, 100, e1, { positionSeconds: 1000, durationSeconds: 1000 });
  await db.setProgress(show, 40, e2, { positionSeconds: 400, durationSeconds: 1000 });
  expect(saved(`episode_resume_v1:${e1}`)).toMatchObject({ seq: 2, writer: EPISODE_SAVE_WRITER });
  expect(saved(`episode_resume_v1:${e2}`)).toMatchObject({ seq: 3, writer: EPISODE_SAVE_WRITER, positionSeconds: 400 });

  // Another profile's save order starts on its own.
  db.setActiveProfile(KID);
  await db.setProgress(show, 10, e3, { positionSeconds: 100, durationSeconds: 1000 });
  expect(saved(scopedEpisodeResumeKey(KID_SCOPE, e3))?.seq).toBe(1);
  db.close();
});
