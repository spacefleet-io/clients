/**
 * @req INGS-EDIT-01[runtime]
 * @req INGS-EDIT-02[runtime]
 * @req INGS-EDIT-07[runtime]
 *
 * The import names the edition a dropped file joins: an existing one, or a new one it creates with its name and
 * length (INGS-EDIT-08). Replace (INGS-EDIT-04) removes the stored version of the same quality only once the dropped
 * file is committed, whether that version was uploaded or made by the app from another file.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { defaultEditionId } from "@space/shared/mediaEditions";
import { LibraryDb } from "../src/libraryDb";

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sf-import-names-edition-"));
  process.env.SF_USER_DATA_PATH = root;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const open = async () => {
  const db = await LibraryDb.openLocal("token", "key");
  db.setSyncEnabled(false);
  return db;
};

const addMovie = (db: LibraryDb, id: number) =>
  db.addMediaFromCatalog({
    id,
    type: "movie",
    title: `Movie ${id}`,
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

type LinkOptions = NonNullable<Parameters<LibraryDb["linkFileToMedia"]>[4]>;

/** As the runtime's source commit does: link the file, add its qualities, then the audio track it brought. */
const commit = async (db: LibraryDb, mediaId: string, name: string, qualities: string[], options: LinkOptions = {}) => {
  const fileId = await db.linkFileToMedia(mediaId, `${name}.mkv`, null, null, options);
  for (const quality of qualities) {
    await db.addMediaFormat(mediaId, fileId, quality, "h264", 1024, [{ key: `${name}/${quality}/c1`, sizeBytes: 1000 }], 8000, {
      initKey: `${name}/${quality}/init`,
      initSize: 10,
      durationSeconds: 60,
      totalSize: 1010,
    });
  }
  await db.addAudioTrackWithChunks({
    mediaId,
    fileId,
    season: null,
    episode: null,
    language: "en",
    label: "English",
    codec: "aac",
    initKey: `${name}/a/init`,
    initSize: 10,
    durationSeconds: 60,
    totalSize: 110,
    chunks: [{ key: `${name}/a/c1`, sizeBytes: 100 }],
  });
  return fileId;
};

const formatId = (db: LibraryDb, mediaId: string, fileId: string, quality: string) =>
  db.getMediaDetails(mediaId)!.formats.find((format) => format.fileId === fileId && format.quality === quality)!.id;

describe("the import names the edition (INGS-EDIT-01, INGS-EDIT-08)", () => {
  it("creates a new edition with its name and length, and a second file of it joins the same edition", async () => {
    const db = await open();
    const mediaId = await addMovie(db, 501);
    const theatrical = await commit(db, mediaId, "movie.1080p", ["1080p"]);
    const extended = { editionId: "ed-extended", newEdition: { name: "Extended", durationSeconds: 10_680 } };
    const ext4k = await commit(db, mediaId, "movie.extended.2160p", ["2160p"], extended);
    const ext1080 = await commit(db, mediaId, "movie.extended.1080p", ["1080p"], extended);

    const details = db.getMediaDetails(mediaId)!;
    const editionOf = (fileId: string) => details.files.find((file) => file.id === fileId)?.editionId;
    expect(editionOf(theatrical)).toBe(defaultEditionId(mediaId, null, null));
    expect(editionOf(ext4k)).toBe("ed-extended");
    expect(editionOf(ext1080)).toBe("ed-extended");
    const editions = (details.editions ?? []).map((e) => ({ id: e.id, name: e.name, durationSeconds: e.durationSeconds }));
    expect(editions).toContainEqual({ id: "ed-extended", name: "Extended", durationSeconds: 10_680 });
    expect(editions.filter((e) => e.id === "ed-extended")).toHaveLength(1);
  });

  it("refuses an edition of another movie, so a file never lands in a cut it does not belong to", async () => {
    const db = await open();
    const first = await addMovie(db, 502);
    const second = await addMovie(db, 503);
    const edition = db.addMediaEdition(first, { name: "Director's Cut", durationSeconds: 9000 });
    expect(() => db.linkFileToMedia(second, "other.mkv", null, null, { editionId: edition })).toThrow(/EDITION/);
    expect(db.getMediaDetails(second)!.files).toHaveLength(0);
  });
});

describe("Replace removes the stored version once the dropped file is in (INGS-EDIT-02, INGS-EDIT-07)", () => {
  it("removes an uploaded version and hands its tracks to the new version of the same edition", async () => {
    const db = await open();
    const mediaId = await addMovie(db, 504);
    const old = await commit(db, mediaId, "old.1080p", ["1080p"]);
    const fresh = await commit(db, mediaId, "new.1080p", ["1080p"]);

    await db.replaceStoredVersion(formatId(db, mediaId, old, "1080p"));

    const details = db.getMediaDetails(mediaId)!;
    expect(details.files.map((file) => file.id)).toEqual([fresh]);
    expect(details.formats.map((format) => `${format.fileId}:${format.quality}`)).toEqual([`${fresh}:1080p`]);
    expect(details.audioTracks.map((track) => `${track.fileId}:${track.initKey}`).sort()).toEqual(
      [`${fresh}:old.1080p/a/init`, `${fresh}:new.1080p/a/init`].sort()
    );
  });

  it("@req STOR-PLACE-10[runtime] @bugfix @regression-proof names the pieces the replaced version alone used, never a track handed on", async () => {
    const db = await open();
    const mediaId = await addMovie(db, 507);
    const old = await commit(db, mediaId, "old.1080p", ["1080p"]);
    await commit(db, mediaId, "new.1080p", ["1080p"]);
    const before = db.getMediaObjectKeys(mediaId).map(String);

    const freed = await db.replaceStoredVersion(formatId(db, mediaId, old, "1080p"));

    const after = new Set(db.getMediaObjectKeys(mediaId).map(String));
    console.info("[replace-frees-pieces]", JSON.stringify({ before, freed, after: [...after] }));
    expect(freed.length).toBeGreaterThan(0);
    expect([...freed].sort()).toEqual(before.filter((key) => !after.has(key)).sort());
    expect(freed).not.toContain("old.1080p/a/init");
    expect(freed.some((key) => key.startsWith("new.1080p"))).toBe(false);
  });

  it("removes only the replaced quality the app made, keeping the file's other qualities", async () => {
    const db = await open();
    const mediaId = await addMovie(db, 505);
    const uhd = await commit(db, mediaId, "movie.2160p", ["2160p", "1080p"]);
    const hd = await commit(db, mediaId, "movie.1080p", ["1080p"]);

    await db.replaceStoredVersion(formatId(db, mediaId, uhd, "1080p"));

    const details = db.getMediaDetails(mediaId)!;
    expect(details.files.map((file) => file.id).sort()).toEqual([uhd, hd].sort());
    expect(details.formats.map((format) => `${format.fileId}:${format.quality}`).sort()).toEqual(
      [`${uhd}:2160p`, `${hd}:1080p`].sort()
    );
    expect(details.audioTracks.map((track) => track.fileId).sort()).toEqual([uhd, hd].sort());
  });

  it("does nothing when the stored version is already gone, so a commit run again after a restart is harmless", async () => {
    const db = await open();
    const mediaId = await addMovie(db, 506);
    const old = await commit(db, mediaId, "old.1080p", ["1080p"]);
    const fresh = await commit(db, mediaId, "new.1080p", ["1080p"]);
    const replaced = formatId(db, mediaId, old, "1080p");

    await db.replaceStoredVersion(replaced);
    await db.replaceStoredVersion(replaced);

    expect(db.getMediaDetails(mediaId)!.files.map((file) => file.id)).toEqual([fresh]);
  });
});
