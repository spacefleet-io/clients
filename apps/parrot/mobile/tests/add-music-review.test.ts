/**
 * @test-id PARROT-MOBILE-ADD-MUSIC-REVIEW-001
 * @level unit (real songs, the real scan, review session and checks; fake file reader, queue, lookup and account reads)
 * @req PAR-UP-17[parrot]
 * @why The phone's import review names files by their path in the picked folder and gives the picked ones back. A
 *   mix-up here sends the wrong file, loses a lyrics file, or gives back a song that is still being sent, which then
 *   never uploads.
 * @covers apps/parrot/mobile/src/lib/addMusicReview.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import type { PickedFile } from "@space/mobile-upload";
import type { ParrotImportSelection } from "@space/parrot-ingest/review";
import type { AccountStorageSummary } from "@space/shared/api";
import { openAddMusicReview, type AddMusicReview, type AddMusicReviewDeps } from "../src/lib/addMusicReview";

const REPO = path.resolve(import.meta.dirname, "../../../..");
const tone = (name: string) => new Uint8Array(readFileSync(path.join(REPO, "packages/parrot-core/tests/fixtures/stream", name)));
const text = (words: string) => new TextEncoder().encode(words);

let contents: Map<string, Uint8Array>;
let released: string[];
let added: Parameters<AddMusicReviewDeps["queue"]["add"]>[0][];
let batches: { ended: boolean; bytes: number; sentBytes: number }[];
let keptLyrics: string[];
let deps: AddMusicReviewDeps;

const pick = (uri: string, relativePath: string, bytes: Uint8Array): PickedFile => {
  contents.set(uri, bytes);
  return { uri, name: relativePath.split("/").at(-1)!, relativePath, size: bytes.length };
};
const select = ({ scan }: AddMusicReview, file: string): ParrotImportSelection[number] => {
  const { artist, album, title, disc, number } = scan.entries.find((entry) => entry.file === file)!;
  return { file, artist, album, title, disc, number };
};

beforeEach(() => {
  contents = new Map();
  released = [];
  added = [];
  batches = [];
  keptLyrics = [];
  deps = {
    readRange: async (uri, offset, length) => contents.get(uri)!.slice(offset, offset + length),
    releaseFile: async ({ uri }) => void released.push(uri),
    queue: {
      add: async (request) => {
        added.push(request);
        return "batch-1";
      },
      snapshot: () => ({ batches }) as unknown as ReturnType<AddMusicReviewDeps["queue"]["snapshot"]>,
    } as AddMusicReviewDeps["queue"],
    client: () => Promise.reject(new Error("offline")),
    libraryAlbums: async () => [],
    keepPicture: async () => null,
    quota: {
      storage: async () => ({ plan: "free", usedBytes: 5, reservedBytes: 0, limitBytes: 100 }) as AccountStorageSummary,
      billingPeriod: async () => "monthly",
      autoScale: async () => null,
    },
    makeAutoScaleRoom: () => Promise.reject(new Error("not asked")),
    keepLibraryLyrics: async (placed) => void keptLyrics.push(...placed.map(({ trackId }) => trackId)),
    log: () => {},
    note: () => {},
    fail: () => {},
  };
});

it("sends each of two files with one path, from its own place on the phone", async () => {
  const review = await openAddMusicReview([pick("content://a", "Mix/song.mp3", tone("tone.mp3")), pick("content://b", "Mix/song.mp3", tone("tone.flac"))], deps);
  const names = review.scan.entries.map(({ file }) => file).sort();
  expect(names).toEqual(["2/Mix/song.mp3", "Mix/song.mp3"]);
  expect(review.scan.folders).toEqual(["Mix"]);
  await review.calls.confirmImport(names.map((name) => select(review, name)), []);
  const items = added[0]!.items;
  expect(items.map(({ file }) => file.uri).sort()).toEqual(["content://a", "content://b"]);
  expect(items.map(({ meta }) => meta.relativePath)).toEqual(["Mix/song.mp3", "Mix/song.mp3"]);
  expect(items.every(({ file, bytes }) => bytes >= file.size)).toBe(true);
  expect(released).toEqual([]);
});

it("sends the words of a lyrics file with its song, and gives back hidden files and other kinds at once", async () => {
  const review = await openAddMusicReview(
    [
      pick("content://song", "Album/01.mp3", tone("tone.mp3")),
      pick("content://words", "Album/01.lrc", text("[00:00.10] Hello words")),
      pick("content://ghost", "Album/._01.mp3", tone("tone.mp3")),
      pick("content://jpg", "Album/cover.jpg", text("jpg")),
      pick("content://own", ".mine.flac", tone("tone.flac")),
    ],
    deps
  );
  expect(released.sort()).toEqual(["content://ghost", "content://jpg"]);
  expect(review.scan.entries.map(({ file }) => file).sort()).toEqual([".mine.flac", "Album/01.mp3"]);
  await review.calls.confirmImport([select(review, "Album/01.mp3")], [{ lyricsFile: "Album/01.lrc", song: { file: "Album/01.mp3" } }]);
  expect(added[0]!.items[0]!.meta.edit.lyrics?.synced).toContain("Hello words");
  // The words travel with the song: only it is still needed.
  expect(released.sort()).toEqual(["content://ghost", "content://jpg", "content://own", "content://words"]);
});

it("counts a file it cannot read, and gives it back once the review is answered", async () => {
  const review = await openAddMusicReview([pick("content://junk", "junk.flac", text("nope!")), pick("content://ok", "ok.mp3", tone("tone.mp3"))], deps);
  expect(review.scan.unreadable).toHaveLength(1);
  expect(released).toEqual([]);
  await review.calls.confirmImport([select(review, "ok.mp3")], []);
  expect(released).toEqual(["content://junk"]);
});

it("keeps lyrics placed on a song of the library without starting an import", async () => {
  const review = await openAddMusicReview([pick("content://words", "words.lrc", text("[00:00.10] Hello words"))], deps);
  await review.calls.confirmImport([], [{ lyricsFile: "words.lrc", song: { trackId: "track-1" } }]);
  expect(added).toEqual([]);
  expect(keptLyrics).toEqual(["track-1"]);
  expect(released).toEqual(["content://words"]);
});

it("gives every file back on cancel, and when the reading is stopped", async () => {
  const songs = () => [pick("content://a", "a.mp3", tone("tone.mp3")), pick("content://b", "b.flac", tone("tone.flac"))];
  const review = await openAddMusicReview(songs(), deps);
  await review.calls.cancelImport();
  expect(released.sort()).toEqual(["content://a", "content://b"]);
  released = [];
  const stop = new AbortController();
  stop.abort();
  await expect(openAddMusicReview(songs(), deps, { signal: stop.signal })).rejects.toThrow();
  expect(released.sort()).toEqual(["content://a", "content://b"]);
});

it("gives nothing back when the import could not be kept", async () => {
  const review = await openAddMusicReview([pick("content://a", "a.mp3", tone("tone.mp3")), pick("content://b", "b.flac", tone("tone.flac"))], deps);
  deps.queue.add = () => Promise.reject(new Error("disk full"));
  await expect(review.calls.confirmImport([select(review, "a.mp3")], [])).rejects.toThrow("disk full");
  expect(released).toEqual([]);
});

it("counts against the plan only what is still to be sent", async () => {
  batches = [
    { ended: false, bytes: 1000, sentBytes: 400 },
    { ended: true, bytes: 5000, sentBytes: 100 },
  ];
  const review = await openAddMusicReview([pick("content://a", "a.mp3", tone("tone.mp3"))], deps);
  expect(await review.calls.importQuotaFigures()).toMatchObject({ ok: true, value: { pendingLocalBytes: 600 } });
  deps.quota.storage = () => Promise.reject(new Error("unreachable"));
  const offline = await openAddMusicReview([pick("content://a", "a.mp3", tone("tone.mp3"))], deps);
  expect(await offline.calls.importQuotaFigures()).toEqual({ ok: false, code: "request_failed" });
});
