/**
 * @req INGS-EDIT-02[runtime]
 * @req LIB-EDIT-01[runtime]
 * @req PLAY-TRACK-09[badger-mobile,badger-tv]
 *
 * Adding a file to a movie or episode that already has one used to delete every file of that movie or episode,
 * with its qualities and tracks (a 4K added beside a 1080p left only the 4K). A new file is one more
 * version; only a commit run again under the same file id replaces its own earlier rows. Deleting a version hands
 * the tracks it brought to the next version of the same edition, so the edition keeps its sound and subtitles.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { LibraryDb } from "../src/libraryDb";

let root = "";
let originalFetch: typeof globalThis.fetch;

beforeEach(() => {
  // An episode delete removes its stored pieces first and stops when that fails (STOR-PLACE-10): storage accepts here.
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ deleted: 0, reclaimedBytes: 0 })) as unknown as typeof globalThis.fetch;
  root = mkdtempSync(join(tmpdir(), "sf-link-keeps-versions-"));
  process.env.SF_USER_DATA_PATH = root;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const open = async () => {
  const db = await LibraryDb.openLocal("token", "key");
  db.setSyncEnabled(false);
  return db;
};

const addMovie = (db: LibraryDb) =>
  db.addMediaFromCatalog({
    id: 120,
    type: "movie",
    title: "The Fellowship of the Ring",
    originalTitle: null,
    originalLanguage: "en",
    overview: null,
    year: "2001",
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [],
    trailers: [],
    seasons: [],
    episodes: [],
    totalEpisodes: 0,
  });

const addShow = (db: LibraryDb) =>
  db.addMediaFromCatalog({
    id: 9002,
    type: "tv",
    title: "Versions Show",
    originalTitle: null,
    originalLanguage: "en",
    overview: null,
    year: "2026",
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [],
    trailers: [],
    seasons: [{ seasonNumber: 1, name: "Season 1", overview: null, posterPath: null, episodeCount: 2, airDate: null }],
    episodes: [
      { seasonNumber: 1, episodeNumber: 1, name: "One", overview: null, stillPath: null, airDate: null },
      { seasonNumber: 1, episodeNumber: 2, name: "Two", overview: null, stillPath: null, airDate: null },
    ],
    totalEpisodes: 2,
  });

type Slot = { season: number | null; episode: number | null };
const MOVIE: Slot = { season: null, episode: null };

/** As the runtime's source commit does: link the file, add its qualities, then the tracks it brought. */
const commit = async (
  db: LibraryDb,
  mediaId: string,
  name: string,
  qualities: string[],
  options: { slot?: Slot; fileId?: string; editionId?: string | null; tracks?: boolean } = {}
) => {
  const slot = options.slot ?? MOVIE;
  const fileId = await db.linkFileToMedia(mediaId, `${name}.mkv`, slot.season, slot.episode, {
    fileId: options.fileId,
    editionId: options.editionId,
  });
  for (const quality of qualities) {
    await db.addMediaFormat(mediaId, fileId, quality, "h264", 1024, [{ key: `${name}/${quality}/c1`, sizeBytes: 1000 }], 8000, {
      initKey: `${name}/${quality}/init`,
      initSize: 10,
      durationSeconds: 60,
      totalSize: 1010,
    });
  }
  if (options.tracks !== false) {
    await db.addAudioTrackWithChunks({
      mediaId,
      fileId,
      season: slot.season,
      episode: slot.episode,
      language: "en",
      label: "English",
      codec: "aac",
      initKey: `${name}/a/init`,
      initSize: 10,
      durationSeconds: 60,
      totalSize: 110,
      chunks: [{ key: `${name}/a/c1`, sizeBytes: 100 }],
    });
    await db.addSubtitleTrackWithObject({
      mediaId,
      fileId,
      season: slot.season,
      episode: slot.episode,
      language: "fr",
      label: "French",
      objectKey: `${name}/s/sub`,
      format: "vtt",
    });
  }
  return fileId;
};

const snapshot = (db: LibraryDb, mediaId: string) => {
  const details = db.getMediaDetails(mediaId)!;
  return {
    files: details.files.map((f) => f.filename).sort(),
    formats: details.formats.map((f) => `${f.fileId}:${f.quality}`).sort(),
    audio: details.audioTracks.map((t) => `${t.fileId}:${t.initKey}`).sort(),
    subtitles: details.subtitleTracks.map((t) => `${t.fileId}:${t.objectKey}`).sort(),
    details,
  };
};

describe("adding a file keeps the other versions (INGS-EDIT-02)", () => {
  it("keeps the 1080p, its qualities and its tracks when a 4K of the same movie is added", async () => {
    const db = await open();
    const mediaId = await addMovie(db);
    const hd = await commit(db, mediaId, "fotr.1080p", ["1080p", "360p"]);
    const uhd = await commit(db, mediaId, "fotr.2160p", ["2160p"], { tracks: false });

    const after = snapshot(db, mediaId);
    expect(after.files).toEqual(["fotr.1080p.mkv", "fotr.2160p.mkv"]);
    expect(after.formats).toEqual([`${hd}:1080p`, `${hd}:360p`, `${uhd}:2160p`].sort());
    expect(after.audio).toEqual([`${hd}:fotr.1080p/a/init`]);
    expect(after.subtitles).toEqual([`${hd}:fotr.1080p/s/sub`]);
    // Both versions are of the movie's one edition, so the 4K plays the sound the 1080p brought.
    expect(after.details.files.map((f) => f.editionId)).toEqual([after.details.files[0]!.editionId, after.details.files[0]!.editionId]);
    // The first-stored version stays first, so players that open the first file keep playing it.
    expect(after.details.files[0]!.id).toBe(hd);
    db.close();
  });

  it("keeps an episode's other version and leaves the other episode alone", async () => {
    const db = await open();
    const mediaId = await addShow(db);
    const e1 = await commit(db, mediaId, "e1.1080p", ["1080p"], { slot: { season: 1, episode: 1 } });
    const e2 = await commit(db, mediaId, "e2.1080p", ["1080p"], { slot: { season: 1, episode: 2 } });
    const e2uhd = await commit(db, mediaId, "e2.2160p", ["2160p"], { slot: { season: 1, episode: 2 } });

    const after = snapshot(db, mediaId);
    expect(after.files).toEqual(["e1.1080p.mkv", "e2.1080p.mkv", "e2.2160p.mkv"]);
    expect(after.formats).toEqual([`${e1}:1080p`, `${e2}:1080p`, `${e2uhd}:2160p`].sort());
    expect(after.audio).toHaveLength(3);
    db.close();
  });

  it("replaces only its own rows when the same commit runs again under the same file id", async () => {
    const db = await open();
    const mediaId = await addMovie(db);
    const other = await commit(db, mediaId, "fotr.1080p", ["1080p"]);
    const first = await commit(db, mediaId, "fotr.2160p", ["2160p", "720p"], { fileId: "job-1" });
    const again = await commit(db, mediaId, "fotr.2160p", ["2160p"], { fileId: "job-1" });

    expect(first).toBe("job-1");
    expect(again).toBe("job-1");
    const after = snapshot(db, mediaId);
    expect(after.files).toEqual(["fotr.1080p.mkv", "fotr.2160p.mkv"]);
    expect(after.formats).toEqual([`${other}:1080p`, "job-1:2160p"]);
    expect(after.audio).toEqual([`${other}:fotr.1080p/a/init`, "job-1:fotr.2160p/a/init"]);
    db.close();
  });
});

describe("deleting a version keeps its edition's tracks (LIB-EDIT-01, PLAY-TRACK-09)", () => {
  it("hands the tracks to the edition's next version, and the last version takes them with it", async () => {
    const db = await open();
    const mediaId = await addMovie(db);
    const hd = await commit(db, mediaId, "fotr.1080p", ["1080p"]);
    const uhd = await commit(db, mediaId, "fotr.2160p", ["2160p"], { tracks: false });

    db.deleteMediaFile(hd);
    const handed = snapshot(db, mediaId);
    expect(handed.files).toEqual(["fotr.2160p.mkv"]);
    expect(handed.formats).toEqual([`${uhd}:2160p`]);
    expect(handed.audio).toEqual([`${uhd}:fotr.1080p/a/init`]);
    expect(handed.subtitles).toEqual([`${uhd}:fotr.1080p/s/sub`]);

    db.deleteMediaFile(uhd);
    const gone = snapshot(db, mediaId);
    expect(gone.files).toEqual([]);
    expect(gone.audio).toEqual([]);
    expect(gone.subtitles).toEqual([]);
    db.close();
  });

  it("never hands a version's tracks to another edition", async () => {
    const db = await open();
    const mediaId = await addMovie(db);
    const extended = db.addMediaEdition(mediaId, { name: "Extended" });
    const theatrical = await commit(db, mediaId, "fotr.th", ["1080p"]);
    const ext = await commit(db, mediaId, "fotr.ext", ["1080p"], { editionId: extended });

    db.deleteMediaFile(ext);
    const after = snapshot(db, mediaId);
    expect(after.files).toEqual(["fotr.th.mkv"]);
    expect(after.audio).toEqual([`${theatrical}:fotr.th/a/init`]);
    expect(after.subtitles).toEqual([`${theatrical}:fotr.th/s/sub`]);
    db.close();
  });

  it("removes every version of a deleted episode", async () => {
    const db = await open();
    const mediaId = await addShow(db);
    const e1 = await commit(db, mediaId, "e1.1080p", ["1080p"], { slot: { season: 1, episode: 1 } });
    await commit(db, mediaId, "e2.1080p", ["1080p"], { slot: { season: 1, episode: 2 } });
    await commit(db, mediaId, "e2.2160p", ["2160p"], { slot: { season: 1, episode: 2 } });
    const target = db.getMediaDetails(mediaId)!.episodes.find((e) => e.episodeNumber === 2)!;

    const result = await db.deleteEpisode(mediaId, target.id);
    expect(result.deletedFile).toBe(true);
    const after = snapshot(db, mediaId);
    expect(after.files).toEqual(["e1.1080p.mkv"]);
    expect(after.formats).toEqual([`${e1}:1080p`]);
    expect(after.audio).toEqual([`${e1}:e1.1080p/a/init`]);
    expect(after.subtitles).toEqual([`${e1}:e1.1080p/s/sub`]);
    db.close();
  });
});
