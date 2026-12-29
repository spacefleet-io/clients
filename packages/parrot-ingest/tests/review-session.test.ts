/**
 * @test-id PARROT-INGEST-REVIEW-SESSION-001
 * @level unit (the real session, matcher and checks; the music lookup, the library and the pictures' store are given)
 * @why PAR-UP-05, PAR-UP-08: the computer and the phone answer one import review with this code. What the user
 *      confirmed must reach the import whole (the album's genres were once dropped here), and nothing else may: no file
 *      outside the scan, no picture the review never gave, no answer to a question asked before the review closed.
 * @covers packages/parrot-ingest/src/reviewSession.ts
 * @covers packages/parrot-ingest/src/importQuotaFigures.ts
 */
import { expect, it } from "bun:test";
import type { AccountStorageSummary } from "@space/shared/api";
import type { ParrotImportSelection } from "../src/importReview";
import { createParrotReviewSession, readParrotImportQuota, type ParrotReviewSessionDeps } from "../src/reviewSession";
import type { ParrotImportScan } from "../src/scanSongs";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const song = (file: string, title: string, number: number) => ({ file, size: 10, artist: "Linnet Park", album: "Meltway", title, disc: 1, number, durationMs: 200_000 });
const scan: ParrotImportScan = {
  folders: ["Meltway"],
  entries: [song("Meltway/01 Fable.mp3", "Fable", 1), song("Meltway/02 Nook.mp3", "Nook", 2)],
  albums: 1,
  artists: 1,
  totalBytes: 20,
  unreadable: [],
  lyrics: [{ file: "Meltway/01 Fable.lrc", text: "[00:01.00] Fable words" }, { file: "Meltway/other.lrc", text: "[00:01.00] Other words" }],
};
const [fable, nook] = scan.entries.map(({ file, artist, album, title, disc, number }) => ({ file, artist, album, title, disc, number })) as [ParrotImportSelection[number], ParrotImportSelection[number]];

type Client = Awaited<ReturnType<ParrotReviewSessionDeps["client"]>>;
const client = (patch: Partial<Client> = {}): Client => ({
  musicRecordings: async () => ({ results: [] }),
  musicAlbums: async () => ({ results: [] }),
  musicCover: async () => ({ cover: null }),
  musicArtistImage: async () => ({ image: null }),
  ...patch,
});
const open = (deps: Partial<ParrotReviewSessionDeps> = {}) =>
  createParrotReviewSession({
    scan,
    client: async () => client(),
    libraryAlbums: async () => [],
    fileCover: async () => null,
    keepPicture: async ({ bytes }) => ({ id: `picture:${bytes[0]}`, data: `small-${bytes[0]}`, width: 10, height: 10 }),
    log: () => {},
    fail: () => {},
    ...deps,
  });

it("passes on the album's genres and ids, and leaves out what the review never gave", () => {
  const { edits } = open().confirm(
    [
      { ...fable, albumGenres: ["dream pop", "shoegaze"], albumMusicId: "album-1", trackMusicId: "discogs-7", coverPicture: "picture:unknown", number: 0, year: 1999 },
      { ...nook, file: "/etc/passwd" },
    ],
    [],
  );
  expect([...edits.keys()]).toEqual([fable.file]);
  const edit = edits.get(fable.file)!;
  expect(edit.albumGenres).toEqual(["dream pop", "shoegaze"]);
  expect(edit.albumMusicId).toBe("album-1");
  expect(edit.trackMusicId).toBeUndefined();
  expect(edit.coverPicture).toBeUndefined();
  expect(edit.number).toBeUndefined();
  expect(edit.year).toBe(1999);
});

it("puts each lyrics file on one song, and drops a same-name file the user took off", () => {
  const { edits, libraryLyrics } = open().confirm(
    [fable, nook],
    [
      { lyricsFile: "Meltway/other.lrc", song: { file: nook.file } },
      { lyricsFile: "Meltway/other.lrc", song: { trackId: "track-1" } },
      { lyricsFile: "Meltway/unknown.lrc", song: { trackId: "track-1" } },
    ],
  );
  expect(edits.get(nook.file)!.lyrics?.synced).toContain("Other words");
  expect(edits.get(fable.file)!.lyrics).toBeNull();
  expect(libraryLyrics).toEqual([]);
  const kept = open().confirm([], [{ lyricsFile: "Meltway/01 Fable.lrc", song: { trackId: "track-1" } }]);
  expect(kept.edits.size).toBe(0);
  expect(kept.libraryLyrics.map(({ trackId }) => trackId)).toEqual(["track-1"]);
});

it("shows each built-in picture once with its count, reads a file once, and lets the import use it", async () => {
  const read: string[] = [];
  const session = open({
    fileCover: async (file) => {
      read.push(file);
      return { bytes: PNG_BYTES, mime: "image/png" };
    },
  });
  const files = scan.entries.map((entry) => entry.file);
  const pictures = await session.importAlbumPictures([...files, "/etc/passwd"]);
  expect(pictures).toEqual([{ id: "picture:137", data: "small-137", width: 10, height: 10, files: 2 }]);
  expect(await session.importAlbumPictures([files[0]!])).toEqual([{ ...pictures[0]!, files: 1 }]);
  expect(read).toEqual(files);
  const picked = await session.addPicture({ bytes: JPEG_BYTES, mime: "image/jpeg" });
  expect(await session.addPicture({ bytes: new TextEncoder().encode("<svg/>"), mime: "image/svg+xml" })).toBeNull();
  const { edits } = session.confirm([{ ...fable, coverPicture: "picture:137" }, { ...nook, coverPicture: picked!.id }], []);
  expect([...edits.values()].map((edit) => edit.coverPicture)).toEqual(["picture:137", "picture:255"]);
});

it("stops one album's lookup, or all of them when the review is answered", async () => {
  const waiting = client({ musicRecordings: () => new Promise(() => {}), musicAlbums: () => new Promise(() => {}) });
  const session = open({ client: async () => waiting });
  const first = session.matchImportAlbum({ id: "a", files: [fable.file] });
  const second = session.matchImportAlbum({ id: "b", files: [nook.file] });
  session.stopImportAlbumMatch("a");
  expect(await first).toEqual({ kind: "stopped" });
  session.close();
  expect(await second).toEqual({ kind: "stopped" });
  expect(await session.matchImportAlbum({ id: "c", files: [nook.file] })).toEqual({ kind: "stopped" });
});

it("keeps the songs as they are when the lookup cannot be reached", async () => {
  const session = open({ client: () => Promise.reject(new Error("501")) });
  expect(await session.matchImportAlbum({ id: "a", files: [fable.file] })).toEqual({ kind: "found", albums: [], unidentified: [{ file: fable.file, reason: "lookup-failed" }] });
  expect(await session.searchImportAlbums({ artist: "Linnet Park", album: "" })).toEqual({ kind: "failed" });
  expect(await session.importArtistPhoto("artist-1")).toEqual({ photo: null, credit: null });
});

// @req REL-LOG-06[parrot]
it("never names a song in the lines that reach the feedback log", async () => {
  const failed: string[] = [];
  const session = open({
    client: () => Promise.reject(new Error("501")),
    fileCover: (file) => Promise.reject(new Error(`cannot open ${file}`)),
    fail: (line) => void failed.push(line),
  });
  const files = scan.entries.map((entry) => entry.file);
  expect(await session.importAlbumPictures(files)).toEqual([]);
  await session.matchImportAlbum({ id: "Linnet Park Meltway", files });
  await session.searchImportAlbums({ artist: "Linnet Park", album: "Meltway" });
  expect(failed).toHaveLength(4);
  expect(failed.join("\n")).not.toMatch(/fable|nook|meltway|linnet/i);
});

it("reads the storage twice at most, and never holds the import for the plan's details", async () => {
  const storage = { plan: "free", usedBytes: 5, reservedBytes: 0, limitBytes: 100 } as AccountStorageSummary;
  let reads = 0;
  const failing = new Error("unreachable");
  const rest = { pending: async () => ({ bytes: 7, note: "" }), billingPeriod: () => Promise.reject(failing), autoScale: () => Promise.reject(failing) };
  const flaky = async () => {
    if (++reads === 1) throw failing;
    return storage;
  };
  expect(await readParrotImportQuota({ ...rest, storage: flaky }, () => {})).toEqual({ ok: true, value: { storage, pendingLocalBytes: 7, billingPeriod: "monthly", autoScale: null } });
  expect(reads).toBe(2);
  expect(await readParrotImportQuota({ ...rest, storage: () => Promise.reject(failing) }, () => {})).toEqual({ ok: false, storageError: failing });
  expect(await readParrotImportQuota({ ...rest, storage: async () => storage, pending: () => Promise.reject(failing) }, () => {})).toEqual({ ok: false, storageError: null });
});
