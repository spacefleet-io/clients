/**
 * @test-id SHARED-ARTWORK-STATE-001
 * @level unit
 * @req UX-WAIT-03
 * @req UX-WAIT-08
 * @why Chris 2026-11-16: "some posters show up without images (I suppose while the image loads) ... there should be a
 *   small spinning thing showing that it's loading. A simple black poster looks like something is broken". Every tile
 *   on every client runs these transitions: loading (spinner), loaded (picture), failed (icon and title), never stuck.
 */
import { describe, expect, it } from "vitest";
import {
  ARTWORK_LOAD_TIMEOUT_MS,
  ARTWORK_SPINNER_DELAY_MS,
  artworkAwaitsSource,
  artworkLayers,
  artworkReducer,
  artworkStateFor,
  type ArtworkEvent,
  type ArtworkState,
} from "../src/artworkImage";

const run = (start: ArtworkState, events: ArtworkEvent[]) => events.reduce(artworkReducer, start);
const pending = { type: "source", source: { kind: "pending" } } as const;
const failedRead = { type: "source", source: { kind: "failed" } } as const;
const none = { type: "source", source: { kind: "none" } } as const;
const url = (value: string) => ({ type: "source", source: { kind: "url", url: value } }) as const;

describe("artwork tile states (UX-WAIT-03)", () => {
  it("starts in the look its source gives: loading while fetched or drawn, failed when there is none", () => {
    expect(artworkStateFor({ kind: "pending" })).toEqual({ phase: "loading", shown: null, next: null });
    expect(artworkStateFor({ kind: "url", url: "file:///p.jpg" })).toEqual({ phase: "loading", shown: null, next: "file:///p.jpg" });
    expect(artworkStateFor({ kind: "none" })).toEqual({ phase: "failed", shown: null, next: null });
  });

  it("loading → loaded: the fetch answers, then the image view draws the picture", () => {
    const states = [artworkStateFor({ kind: "pending" })];
    states.push(artworkReducer(states.at(-1)!, url("blob:a")));
    states.push(artworkReducer(states.at(-1)!, { type: "load", url: "blob:a" }));
    console.info("[SHARED-ARTWORK-STATE-001] loaded path", JSON.stringify(states));
    expect(states.map((s) => s.phase)).toEqual(["loading", "loading", "loaded"]);
    expect(states.at(-1)!.shown).toBe("blob:a");
  });

  it("loading → failed: no picture, or the image view cannot draw it", () => {
    expect(run(artworkStateFor({ kind: "pending" }), [none])).toEqual({ phase: "failed", shown: null, next: null });
    expect(run(artworkStateFor({ kind: "pending" }), [url("blob:a"), { type: "error", url: "blob:a" }])).toEqual({ phase: "failed", shown: null, next: null });
  });

  it("a fetch that never answers times out to the fallback; a picture with an address is never timed out", () => {
    const waiting = artworkStateFor({ kind: "pending" });
    expect(artworkAwaitsSource(waiting)).toBe(true);
    expect(artworkReducer(waiting, { type: "timeout" })).toEqual({ phase: "failed", shown: null, next: null });
    // A lazy web <img> may hold its decode until it is scrolled to: the clock does not run for it.
    const drawing = artworkStateFor({ kind: "url", url: "blob:a" });
    expect(artworkAwaitsSource(drawing)).toBe(false);
    expect(artworkReducer(drawing, { type: "timeout" })).toBe(drawing);
    expect(ARTWORK_LOAD_TIMEOUT_MS).toBe(15_000);
    expect(ARTWORK_SPINNER_DELAY_MS).toBeLessThan(ARTWORK_LOAD_TIMEOUT_MS);
  });

  it("a picture that arrives after the tile gave up fades in over the fallback, with no spinner again", () => {
    const states = [run(artworkStateFor({ kind: "pending" }), [{ type: "timeout" }])];
    states.push(artworkReducer(states.at(-1)!, url("blob:late")));
    states.push(artworkReducer(states.at(-1)!, { type: "load", url: "blob:late" }));
    console.info("[SHARED-ARTWORK-STATE-001] late picture", JSON.stringify(states));
    expect(states.map((s) => s.phase)).toEqual(["failed", "failed", "loaded"]);
    // Still waiting again (a new session's fetch) keeps the fallback rather than spinning anew.
    expect(run(states[1]!, [pending])).toEqual({ phase: "failed", shown: null, next: null });
  });

  it("ignores load and error events of a picture the tile no longer shows, and repeats of the same answer", () => {
    const showingB = run(artworkStateFor({ kind: "pending" }), [url("blob:a"), url("blob:b")]);
    expect(showingB).toEqual({ phase: "loading", shown: null, next: "blob:b" });
    expect(artworkReducer(showingB, { type: "load", url: "blob:a" })).toBe(showingB);
    expect(artworkReducer(showingB, { type: "error", url: "blob:a" })).toBe(showingB);
    expect(artworkReducer(showingB, url("blob:b"))).toBe(showingB);
    const loaded = artworkReducer(showingB, { type: "load", url: "blob:b" });
    expect(artworkReducer(loaded, { type: "load", url: "blob:b" })).toBe(loaded);
    const failed = run(artworkStateFor({ kind: "none" }), [none]);
    expect(failed).toEqual({ phase: "failed", shown: null, next: null });
  });
});

describe("a picture replaced on screen (UX-WAIT-08)", () => {
  const showing = run(artworkStateFor({ kind: "pending" }), [url("blob:old"), { type: "load", url: "blob:old" }]);
  const walk = (name: string, events: ArtworkEvent[]) => {
    const states = [showing];
    for (const event of events) states.push(artworkReducer(states.at(-1)!, event));
    console.info(`[UX-WAIT-08] ${name}`, JSON.stringify(states));
    return states;
  };

  it("@bugfix @regression-proof the old picture stays until the new one is drawn, whatever its download does", () => {
    const states = walk("slow, failing, then drawn", [
      { ...pending, replaced: true },
      { type: "timeout" },
      failedRead,
      pending,
      url("blob:new"),
      { type: "load", url: "blob:new" },
    ]);
    expect(states.map((s) => s.phase)).toEqual(states.map(() => "loaded"));
    expect(states.map(artworkLayers)).toEqual([["blob:old"], ["blob:old"], ["blob:old"], ["blob:old"], ["blob:old"], ["blob:new", "blob:old"], ["blob:new"]]);
    expect(states.slice(0, 5).every((s) => !artworkAwaitsSource(s))).toBe(true);
  });

  it("a second replacement takes over from the first, whose late events change nothing", () => {
    const states = walk("two replacements", [url("blob:new-1"), url("blob:new-2"), { type: "load", url: "blob:new-1" }, { type: "error", url: "blob:new-1" }, { type: "load", url: "blob:new-2" }]);
    expect(states.map(artworkLayers)).toEqual([["blob:old"], ["blob:new-1", "blob:old"], ["blob:new-2", "blob:old"], ["blob:new-2", "blob:old"], ["blob:new-2", "blob:old"], ["blob:new-2"]]);
  });

  it("a replacement that will not draw leaves the old one; a removed picture goes at once", () => {
    expect(walk("broken", [url("blob:new"), { type: "error", url: "blob:new" }]).at(-1)).toEqual(showing);
    expect(walk("removed", [none]).at(-1)).toEqual({ phase: "failed", shown: null, next: null });
    expect(walk("removed mid-way", [url("blob:new"), none]).at(-1)).toEqual({ phase: "failed", shown: null, next: null });
  });

  it("the old file lost meanwhile: the new picture still comes in", () => {
    expect(walk("lost while drawing", [url("blob:new"), { type: "error", url: "blob:old" }, { type: "load", url: "blob:new" }]).map((s) => s.phase)).toEqual(["loaded", "loaded", "loading", "loaded"]);
    expect(walk("lost while downloading", [pending, { type: "error", url: "blob:old" }, url("blob:new"), { type: "load", url: "blob:new" }]).at(-1)).toEqual({ phase: "loaded", shown: "blob:new", next: null });
  });

  it("another reference on a tile with only the fallback waits afresh, the same one does not spin again", () => {
    const failed = artworkStateFor({ kind: "failed" });
    expect(failed.phase).toBe("failed");
    expect(artworkReducer(failed, pending).phase).toBe("failed");
    expect(artworkReducer(failed, { ...pending, replaced: true }).phase).toBe("loading");
  });
});
