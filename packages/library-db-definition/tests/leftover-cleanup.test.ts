/**
 * @test-id STOR-PLACE-06-001
 * @level unit (the pure decision, no database, no network)
 * @req STOR-PLACE-06[runtime,badger-desktop,badger-mobile]
 * @req STOR-PLACE-08[runtime,badger-desktop,badger-mobile]
 * @bugfix @regression-proof
 *
 * Why this exists: Chris, 2026-12-22: "there should never be any shard on a user's storage that their client doesn't
 * know of, and all the shards they need to play media they've uploaded should be safe forever unless they delete it".
 * The leftover clean-up decides both halves in one function, shared by every app that cleans up.
 */
import type { MediaDetails } from "@space/shared";
import { LEFTOVER_GRACE_MS, type StoredPiece } from "@space/shared/storageLeftovers";
import { serializeTitleEdit, titleEditKey } from "@space/shared/titleSets";
import { describe, expect, it } from "vitest";
import { PICTURE_LEFTOVER_GRACE_MS, planLeftoverCleanup, UnreadableTitleError } from "../src/leftoverCleanup";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const MINUTE = 60_000;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const placed = (placement: string, name: string) => `media/${placement}/${name}`;
const piece = (key: string, ageMs: number | null): StoredPiece => ({
  key,
  updatedAt: ageMs === null ? null : new Date(NOW - ageMs).toISOString(),
});
const OLD = 30 * 24 * 60 * MINUTE;

const title = (over: Record<string, unknown> = {}) =>
  ({
    id: "title-1",
    posterPath: null,
    backdropPath: null,
    cast: [],
    crew: [],
    seasons: [],
    episodes: [],
    formats: [],
    audioTracks: [],
    subtitleTracks: [],
    ...over,
  }) as unknown as MediaDetails;
const format = (initKey: string | null, chunks: string[], totalSize = 0) => ({
  id: "format-1",
  initKey,
  totalSize,
  chunks: chunks.map((key, index) => ({ key, index, sizeBytes: 1 })),
});

const plan = (stored: StoredPiece[], titles: MediaDetails[] = [], settings: { key: string; value: string }[] = []) => {
  const result = planLeftoverCleanup({ stored, titles, settings, now: NOW });
  console.info(`[leftover-cleanup] ${expect.getState().currentTestName}: ${JSON.stringify(result)}`);
  return result;
};

describe("leftover clean-up", () => {
  it("keeps every piece of a title in the library, however old, and frees the pieces no title uses", () => {
    const init = placed(A, "init");
    const segment = placed(A, "seg-1");
    const gone = placed(B, "seg-1");
    const result = plan([piece(init, OLD), piece(segment, OLD), piece(gone, OLD)], [title({ formats: [format(init, [segment])] })]);
    expect(result).toEqual({ leftovers: [gone], protectedCount: 0, missingKeys: [] });
  });

  it("an upload still running protects all its own pieces, old ones included", () => {
    const stored = [piece(placed(A, "seg-1"), OLD), piece(placed(A, "seg-900"), MINUTE)];
    expect(plan(stored)).toMatchObject({ leftovers: [], protectedCount: 2 });
  });

  it("a recent piece in use also protects the unused pieces uploaded beside it", () => {
    const used = placed(A, "seg-1");
    const stored = [piece(used, MINUTE), piece(placed(A, "old-quality"), OLD)];
    expect(plan(stored, [title({ formats: [format(null, [used])] })])).toMatchObject({ leftovers: [], protectedCount: 1 });
  });

  it("waits 7 days for a title's file, placed or not, and 1 day for a picture, to the minute", () => {
    expect([LEFTOVER_GRACE_MS, PICTURE_LEFTOVER_GRACE_MS]).toEqual([604_800_000, 86_400_000]);
    const stored = [
      piece(placed(A, "young"), LEFTOVER_GRACE_MS - MINUTE),
      piece(placed(B, "due"), LEFTOVER_GRACE_MS + MINUTE),
      piece("shards/gw/young", LEFTOVER_GRACE_MS - MINUTE),
      piece("shards/gw/due", LEFTOVER_GRACE_MS + MINUTE),
      piece("assets/young.jpg", PICTURE_LEFTOVER_GRACE_MS - MINUTE),
      piece("assets/due.jpg", PICTURE_LEFTOVER_GRACE_MS + MINUTE),
      piece("shards/gw/assets/due.jpg", PICTURE_LEFTOVER_GRACE_MS + MINUTE),
    ];
    expect(plan(stored)).toMatchObject({
      leftovers: [placed(B, "due"), "shards/gw/due", "assets/due.jpg", "shards/gw/assets/due.jpg"],
      protectedCount: 3,
    });
  });

  it("never frees a piece whose upload time is unknown or unreadable, nor the pieces uploaded with it", () => {
    const stored = [
      piece(placed(A, "seg-1"), null),
      piece(placed(A, "seg-2"), OLD),
      { key: "assets/a.jpg", updatedAt: "not a date" },
    ];
    expect(plan(stored)).toMatchObject({ leftovers: [], protectedCount: 3 });
  });

  it("frees everything old when the library holds no title", () => {
    expect(plan([piece(placed(A, "seg-1"), OLD), piece("assets/a.jpg", OLD)]).leftovers).toHaveLength(2);
  });

  it("never judges the library's own files", () => {
    const stored = ["library/manifest", "shards/pool/library/chunks/c-1", "dummy_x"].map((key) => piece(key, OLD));
    expect(plan(stored)).toEqual({ leftovers: [], protectedCount: 0, missingKeys: [] });
  });

  it("keeps the pictures a title's settings name, and frees those of a title that is gone", () => {
    const edit = (key: string) =>
      serializeTitleEdit({ title: "T", posterPath: `asset:image/jpeg::${key}`, backdropPath: null, updatedAt: "2026-01-01" });
    const result = plan(
      [piece("assets/live.jpg", OLD), piece("assets/gone.jpg", OLD)],
      [title()],
      [
        { key: titleEditKey("title-1"), value: edit("assets/live.jpg") },
        { key: titleEditKey("title-gone"), value: edit("assets/gone.jpg") },
      ]
    );
    expect(result).toEqual({ leftovers: ["assets/gone.jpg"], protectedCount: 0, missingKeys: [] });
  });

  it("reports the pieces a title needs that the server has no record of", () => {
    const result = plan([piece("seg-1", OLD)], [title({ formats: [format(null, ["seg-1", "seg-2"])] })]);
    expect(result).toEqual({ leftovers: [], protectedCount: 0, missingKeys: ["seg-2"] });
  });

  it("keeps the whole upload of a title whose segment list could not be read", () => {
    const init = placed(A, "init");
    const stored = [piece(init, OLD), piece(placed(A, "seg-1"), OLD), piece(placed(B, "seg-1"), OLD)];
    for (const unread of [{ formats: [format(init, [], 9)] }, { audioTracks: [format(init, [], 9)] }]) {
      expect(plan(stored, [title(unread)])).toMatchObject({ leftovers: [placed(B, "seg-1")], protectedCount: 1 });
    }
  });

  it("refuses to run when an unread title does not say which upload is its own", () => {
    expect(() => plan([], [title({ formats: [format("init-1", [])] })])).toThrow(UnreadableTitleError);
    expect(() => plan([], [title({ audioTracks: [format(null, [], 9)] })])).toThrow(UnreadableTitleError);
    expect(() => plan([], [title({ formats: [format(null, [], 0)] })])).not.toThrow();
  });
});
