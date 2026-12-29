/**
 * @test-id PARROT-MOBILE-ADD-MUSIC-WIRING-001
 * @level unit (the real review, scan, matcher and logger; fake file reader, library and lookup)
 * @req REL-LOG-06[parrot]
 * @why The feedback log and the report trail leave the phone. The import's own lines name the songs, albums and files
 *   it reads, and the scrubber keeps ordinary lowercase words: those lines must stay on the phone.
 * @covers apps/parrot/mobile/src/lib/addMusicWiring.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import type { PickedFile } from "@space/mobile-upload";
import { readErrorLog } from "@space/mobile-shell/logger";
import { openPhoneAddMusicReview } from "../src/lib/addMusicWiring";

const contents = vi.hoisted(() => new Map<string, Uint8Array>());

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@space/mobile-audio-playback", () => ({ withOpusCopy: vi.fn() }));
vi.mock("@space/mobile-shell/media-seal", () => ({ sealSfv1: vi.fn() }));
vi.mock("@space/mobile-upload", () => ({
  hashFile: vi.fn(),
  readFileRange: async (uri: string, offset: number, length: number) => contents.get(uri)!.slice(offset, offset + length),
  releaseFile: async () => undefined,
  withSealedRange: vi.fn(),
}));
vi.mock("../src/lib/addMusicPictures", () => ({ phoneAddMusicPictures: () => ({ keep: async () => null, read: async () => null }) }));
vi.mock("../src/lib/coverCopies", () => ({ phoneCoverCopies: vi.fn() }));
vi.mock("../src/lib/library", () => ({ keepImportedLyrics: async () => undefined, libraryQuery: async () => [], libraryToken: () => "session" }));
vi.mock("../src/lib/lookup", () => ({
  lookupClient: async () => ({ musicRecordings: async () => ({ results: [] }), musicAlbums: async () => ({ results: [] }) }),
}));
vi.mock("../src/lib/songStart", () => ({ phoneSongStartHold: { whenFree: vi.fn() } }));

const pick = (relativePath: string, bytes: Uint8Array): PickedFile => {
  const uri = `file:///${contents.size}`;
  contents.set(uri, bytes);
  return { uri, name: relativePath.split("/").at(-1)!, relativePath, size: bytes.length };
};

it("keeps the names of songs, albums and files out of the feedback log, and their counts in it", async () => {
  const onPhone = vi.spyOn(console, "log");
  const tone = new Uint8Array(readFileSync(path.resolve(import.meta.dirname, "../../../../packages/parrot-core/tests/fixtures/stream/tone.aac")));
  const queue = { add: async () => "batch-1", snapshot: () => ({ batches: [] }) } as unknown as Parameters<typeof openPhoneAddMusicReview>[1]["queue"];
  const review = await openPhoneAddMusicReview(
    [pick("quiet harbour/pale lantern.aac", tone), pick("quiet harbour/hollow reed.flac", new TextEncoder().encode("nope"))],
    { userId: "user-1", queue },
    {},
  );
  const { file, artist, album, disc, number } = review.scan.entries[0]!;
  await review.calls.matchImportAlbum({ id: "quiet harbour", files: [file] });
  await review.calls.confirmImport([{ file, artist, album, title: "amber thicket", disc, number }], []);

  const names = /quiet|harbour|pale|lantern|hollow|reed|amber|thicket/i;
  // The lines naming them were written, on the phone only.
  const phoneLines = onPhone.mock.calls.flat().join("\n");
  for (const name of ["hollow reed", "pale lantern", "amber thicket"]) expect(phoneLines).toContain(name);
  const sent = readErrorLog();
  expect(sent).not.toMatch(names);
  expect(sent).toContain("scan: songs 1, lyrics files 0, unreadable 1");
  expect(sent).toContain("match: songs 1, albums found 0, songs as is 1, on a failed lookup 0");
  expect(sent).toContain("confirm: songs 1 of 1, library songs given lyrics 0");
});
