/**
 * @test-id SHARED-PLAYBACK-EARLY-END-001
 * @level unit
 * @req PLAY-END-01
 *
 * Playback that stops well before the end is reported once, with bounded code fields only (one Bugsink issue per
 * cause and bucket, never fragmented by exact seconds); a normal end, the end zone and the credits never are.
 */
import { describe, expect, it } from "vitest";
import {
  EARLY_END_MESSAGE,
  EarlyEndOnce,
  isEarlyEnd,
  missingSecondsBucket,
  positionBucket,
} from "../src/playbackEarlyEnd";

describe("isEarlyEnd", () => {
  it("is an early end far before the end, before the credits", () => {
    expect(isEarlyEnd({ position: 600, duration: 1320, creditsStart: 1280 })).toBe(true);
    expect(isEarlyEnd({ position: 600, duration: 1320, creditsStart: null })).toBe(true);
  });

  it("is a normal end at the end, in the last 15 s, or in the credits", () => {
    expect(isEarlyEnd({ position: 1318, duration: 1320, creditsStart: null })).toBe(false);
    expect(isEarlyEnd({ position: 1306, duration: 1320, creditsStart: null })).toBe(false);
    expect(isEarlyEnd({ position: 1250, duration: 1320, creditsStart: 1240 })).toBe(false);
  });

  it("never decides without a known length or position", () => {
    expect(isEarlyEnd({ position: 600, duration: 0, creditsStart: null })).toBe(false);
    expect(isEarlyEnd({ position: 600, duration: Number.NaN, creditsStart: null })).toBe(false);
    expect(isEarlyEnd({ position: null, duration: 1320, creditsStart: null })).toBe(false);
  });
});

describe("buckets", () => {
  it("buckets the missing time so one cause stays one issue", () => {
    expect(missingSecondsBucket(20)).toBe("5-30s");
    expect(missingSecondsBucket(90)).toBe("30s-2m");
    expect(missingSecondsBucket(400)).toBe("2-10m");
    expect(missingSecondsBucket(2000)).toBe("10m+");
  });

  it("buckets where playback stopped by quarter", () => {
    expect(positionBucket(10, 1000)).toBe("0-25%");
    expect(positionBucket(300, 1000)).toBe("25-50%");
    expect(positionBucket(600, 1000)).toBe("50-75%");
    expect(positionBucket(900, 1000)).toBe("75-100%");
  });
});

describe("EarlyEndOnce", () => {
  it("reports one early end once per playback, with code fields only", () => {
    const once = new EarlyEndOnce();
    const fields = once.report({ cause: "eof-jumped-to-end", position: 600, duration: 1320, creditsStart: null, retries: 2 });
    expect(fields).toEqual({
      event: "playback-ended-early",
      cause: "eof-jumped-to-end",
      missing: "10m+",
      at: "25-50%",
      retries: 2,
    });
    expect(EARLY_END_MESSAGE).toBe("playback ended early");
    expect(once.report({ cause: "eof-before-end", position: 600, duration: 1320, creditsStart: null, retries: 0 })).toBeNull();
  });

  it("never reports a normal end, and a normal end does not use up the report", () => {
    const once = new EarlyEndOnce();
    expect(once.report({ cause: "eof-before-end", position: 1316, duration: 1320, creditsStart: null, retries: 0 })).toBeNull();
    expect(once.report({ cause: "eof-before-end", position: 100, duration: 1320, creditsStart: null, retries: 0 })).not.toBeNull();
  });

  it("reports again after a reset (next episode, new playback)", () => {
    const once = new EarlyEndOnce();
    once.report({ cause: "eof-before-end", position: 100, duration: 1320, creditsStart: null, retries: 0 });
    once.reset();
    expect(once.report({ cause: "eof-before-end", position: 100, duration: 1320, creditsStart: null, retries: 0 })?.missing).toBe("10m+");
  });
});
