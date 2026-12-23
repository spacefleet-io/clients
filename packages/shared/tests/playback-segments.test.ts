/**
 * @test-id PLAYBACK-SEGMENTS-001
 * @level unit
 * @req LIB-LOAD-02[badger-desktop]
 *
 * The player reads a title's segment lists once, at Play. The library then keeps sending the title without them, and
 * the player puts its lists back on. It must never play a list that belongs to another title or to a track that was
 * stored again since (its segments are other files), and it must notice a track it holds no list for.
 */
import { describe, expect, it } from "vitest";
import { playbackSegmentsOf, withPlaybackSegments } from "../src/playbackSegments";

const chunk = (key: string) => ({ key, sizeBytes: 10, startSeconds: 0 });
const track = (id: string, initKey: string | null, keys: string[]) => ({ id, initKey, chunks: keys.map(chunk) });
const title = (over: Record<string, unknown> = {}) => ({
  id: "film",
  progressPct: 0,
  formats: [track("f1", "f1-init", ["f1-a", "f1-b"]), track("f2", "f2-init", [])],
  audioTracks: [track("a1", "a1-init", ["a1-a"])],
  ...over,
});
/** The same title as the library lists it: no segment lists, and the ids of the tracks that have one. */
const light = (over: Record<string, unknown> = {}) => ({
  ...title(),
  formats: [track("f1", "f1-init", []), track("f2", "f2-init", [])],
  audioTracks: [track("a1", "a1-init", [])],
  playableTrackIds: ["f1", "a1"],
  ...over,
});
const held = playbackSegmentsOf(title());
const keysOf = (details: ReturnType<typeof withPlaybackSegments<ReturnType<typeof light>>>) =>
  details && [...details.formats, ...details.audioTracks].map((entry) => entry.chunks.map((item) => item.key));

describe("withPlaybackSegments", () => {
  it("puts the lists on the title's newest state and drops the ids that stood for them", () => {
    const merged = withPlaybackSegments(light({ progressPct: 42 }), held);
    console.info(`[playback-segments:merge] ${JSON.stringify(merged)}`);
    expect(merged?.progressPct).toBe(42);
    expect(keysOf(merged)).toEqual([["f1-a", "f1-b"], [], ["a1-a"]]);
    expect(merged && "playableTrackIds" in merged).toBe(false);
  });

  it("asks for another read when a held list may be the wrong one", () => {
    const cases = {
      anotherTitle: light({ id: "other" }),
      storedAgain: light({ formats: [track("f1", "f1-init-new", []), track("f2", "f2-init", [])] }),
      audioStoredAgain: light({ audioTracks: [track("a1", "a1-init-new", [])] }),
      nowPlayable: light({ playableTrackIds: ["f1", "f2", "a1"] }),
    };
    const results = Object.fromEntries(Object.entries(cases).map(([name, latest]) => [name, withPlaybackSegments(latest, held)]));
    console.info(`[playback-segments:reread] ${JSON.stringify(results)}`);
    expect(results).toEqual({ anotherTitle: null, storedAgain: null, audioStoredAgain: null, nowPlayable: null });
  });

  it("still plays the other tracks after one was deleted", () => {
    const merged = withPlaybackSegments(light({ audioTracks: [], playableTrackIds: ["f1"] }), held);
    expect(keysOf(merged)).toEqual([["f1-a", "f1-b"], []]);
  });

  it("uses details that already carry their lists as they are", () => {
    const full = title();
    expect(withPlaybackSegments(full, held)).toBe(full);
  });
});
