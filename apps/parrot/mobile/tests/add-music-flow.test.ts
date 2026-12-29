/**
 * @test-id PARROT-MOBILE-ADD-MUSIC-FLOW-001
 * @level unit (the real flow; fake library, review and file release, fake timers)
 * @req PAR-UP-17[parrot]
 * @why Picked files are private copies or saved permissions: one that is never given back stays on the phone for good,
 *   and a pick on an account without a library, or without a connection, must end in a review or in words, never in a
 *   page that keeps turning.
 * @covers apps/parrot/mobile/src/lib/addMusicFlow.ts
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PickedFile } from "@space/mobile-upload";
import { createAddMusicFlow, openLibraryForSongs } from "../src/lib/addMusicFlow";
import type { AddMusicReview } from "../src/lib/addMusicReview";

type FlowDeps = Parameters<typeof createAddMusicFlow>[0];
type Library = Parameters<typeof openLibraryForSongs>[0];
type Status = ReturnType<Library["status"]>;

const file = (name: string): PickedFile => ({ uri: `content://${name}`, name, relativePath: name, size: 1 });
const PICKED = [file("a.flac"), file("b.flac")];
const BOTH = ["content://a.flac", "content://b.flac"];

let released: string[];
let cancelImport: ReturnType<typeof vi.fn<() => Promise<void>>>;
let review: AddMusicReview;

const flowWith = (deps: Partial<FlowDeps> = {}) =>
  createAddMusicFlow({
    openLibrary: async () => true,
    openReview: async () => review,
    releaseFile: async ({ uri }) => void released.push(uri),
    onIdle: () => {},
    log: () => {},
    ...deps,
  });

beforeEach(() => {
  vi.useFakeTimers();
  released = [];
  cancelImport = vi.fn(async () => {});
  review = { calls: { cancelImport } } as unknown as AddMusicReview;
});
afterEach(() => vi.useRealTimers());

it("shows how far the reading is, then the review, and keeps the files for it", async () => {
  const opening = Promise.withResolvers<AddMusicReview>();
  const flow = flowWith({
    openReview: (_picked, { onProgress }) => {
      onProgress(1, 2);
      return opening.promise;
    },
  });
  const opened = flow.open(PICKED);
  await vi.advanceTimersByTimeAsync(0);
  expect(flow.state()).toEqual({ step: "reading", done: 1, total: 2 });
  opening.resolve(review);
  await opened;
  expect(flow.state()).toEqual({ step: "review", review });
  expect(released).toEqual([]);
});

it("keeps files that arrive during a review, and reads them together once it is answered", async () => {
  const later = { calls: { cancelImport: vi.fn() } } as unknown as AddMusicReview;
  const openReview = vi.fn<FlowDeps["openReview"]>().mockResolvedValueOnce(review).mockResolvedValueOnce(later);
  const onIdle = vi.fn();
  const flow = flowWith({ openReview, onIdle });
  await flow.open(PICKED);
  await flow.open([file("c.flac")]);
  await flow.open([file("d.flac")]);
  expect(flow.state()).toEqual({ step: "review", review });
  flow.closeReview();
  await vi.advanceTimersByTimeAsync(0);
  expect(openReview.mock.lastCall?.[0]).toEqual([file("c.flac"), file("d.flac")]);
  expect(flow.state()).toEqual({ step: "review", review: later });
  expect(released).toEqual([]);
  // The covers of the first review must not be cleared under the second one.
  expect(onIdle).not.toHaveBeenCalled();
});

it("reads waiting files even when the ones before them could not be read", async () => {
  const first = Promise.withResolvers<AddMusicReview>();
  const openReview = vi.fn<FlowDeps["openReview"]>().mockReturnValueOnce(first.promise).mockResolvedValueOnce(review);
  const flow = flowWith({ openReview });
  const opened = flow.open(PICKED);
  await flow.open([file("c.flac")]);
  first.reject(new Error("gone"));
  await opened;
  await vi.advanceTimersByTimeAsync(0);
  expect(flow.state()).toEqual({ step: "review", review });
});

it("gives back at sign-out the files that waited, and those that arrive after it", async () => {
  const flow = flowWith();
  await flow.open(PICKED);
  await flow.open([file("c.flac")]);
  flow.stop();
  await flow.open([file("d.flac")]);
  expect(released).toEqual(["content://c.flac", "content://d.flac"]);
});

it("says the library is not open, and gives the files back", async () => {
  const flow = flowWith({ openLibrary: async () => false });
  await flow.open(PICKED);
  expect(flow.state()).toEqual({ step: "idle", problem: "library" });
  expect(released).toEqual(BOTH);
});

it("says the files could not be read; the review itself gave them back", async () => {
  const flow = flowWith({ openReview: () => Promise.reject(new Error("gone")) });
  await flow.open(PICKED);
  expect(flow.state()).toEqual({ step: "idle", problem: "unreadable" });
  expect(released).toEqual([]);
});

it("drops a review that opens after the user stopped the reading, and leaves the next one alone", async () => {
  const first = Promise.withResolvers<AddMusicReview>();
  const next = { calls: { cancelImport: vi.fn() } } as unknown as AddMusicReview;
  const openReview = vi.fn<FlowDeps["openReview"]>().mockReturnValueOnce(first.promise).mockResolvedValueOnce(next);
  const flow = flowWith({ openReview });
  const stopped = flow.open(PICKED);
  await vi.advanceTimersByTimeAsync(0);
  flow.stopReading();
  expect(flow.state()).toEqual({ step: "idle", problem: null });
  await flow.open([file("c.flac")]);
  first.resolve(review);
  await stopped;
  expect(cancelImport).toHaveBeenCalledOnce();
  expect(flow.state()).toEqual({ step: "review", review: next });
});

it("cancels the open review at sign-out", async () => {
  const flow = flowWith();
  await flow.open(PICKED);
  flow.stop();
  expect(cancelImport).toHaveBeenCalledOnce();
});

const libraryAt = (start: Status) => {
  let status = start;
  const listeners = new Set<(status: Status) => void>();
  const become = (next: Status) => {
    status = next;
    for (const listener of [...listeners]) listener(next);
  };
  const library = {
    status: () => status,
    subscribe: (listener: (status: Status) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    create: vi.fn(async () => {}),
    reload: vi.fn(() => become("loading")),
  };
  return { library, become };
};

it("makes the library of an account that has none, once", async () => {
  const { library, become } = libraryAt("missing");
  const opened = openLibraryForSongs(library);
  await vi.advanceTimersByTimeAsync(0);
  become("ready");
  expect(await opened).toBe(true);
  expect(library.create).toHaveBeenCalledOnce();
  expect(library.reload).toHaveBeenCalledOnce();
});

it("tries again a library that did not open, and creates nothing over it", async () => {
  const { library, become } = libraryAt("error");
  const opened = openLibraryForSongs(library);
  become("error");
  expect(await opened).toBe(false);
  expect(library.reload).toHaveBeenCalledOnce();
  expect(library.create).not.toHaveBeenCalled();
});

it("stops waiting for a library that never answers", async () => {
  const { library } = libraryAt("loading");
  const opened = openLibraryForSongs(library);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await opened).toBe(false);
  expect(library.reload).not.toHaveBeenCalled();
});
