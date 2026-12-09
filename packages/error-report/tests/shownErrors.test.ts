/**
 * @test-id error-report-shown-errors
 * @level unit
 * @bugfix @regression-proof
 * @why Chris 2026-12-07 (Parrot Android 0.1.108 from F-Droid, an album of "The Hollow Machine"): the phone showed
 *   "Couldn't play this song. Try again in a moment." and nothing reached Bugsink: an error an app catches and turns
 *   into a message on screen never went to the reporter, and nothing said which step of starting the song broke.
 *   "Bugsink must collect enough data to debug the apps' errors without the device." An error shown on screen is now
 *   reported like a crash guard's, with three fixed-word tags: where it was shown, the step that failed and the
 *   native rejection's code; the scrubber keeps those three and nothing else new.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ init: vi.fn(), close: vi.fn(), captureException: vi.fn() }));
vi.mock("@sentry/react-native", () => sdk);

import { errorCode, errorStep, reportCaughtError, reportShownError, setCaughtErrorSink, withStep, type ReportTags } from "../src/caught";
import { createReactNativeReporting } from "../src/reactNative";
import { scrubErrorEvent } from "../src/scrub";

const DSN = "https://key@reports.example.test/16";
const P = "[error-report-shown-errors]";

/** What React Native hands JS for a rejected native promise: an Error with the rejection's code on it. */
const nativeRejection = (code: string, message: string) => Object.assign(new Error(message), { code });

beforeEach(() => {
  sdk.init.mockReset();
  sdk.close.mockReset().mockResolvedValue(true);
  sdk.captureException.mockReset();
  setCaughtErrorSink(undefined);
});

describe("an error shown on screen", () => {
  it("@bugfix @regression-proof goes to the running reporter with where it was shown, the failed step and the native code", async () => {
    const sent: Array<{ error: unknown; tags: ReportTags }> = [];
    setCaughtErrorSink((error, tags) => sent.push({ error, tags }));
    const rejected = nativeRejection("audio_playback_failed", "Player released");

    const caught = await withStep("set_queue", Promise.reject(rejected)).catch((error: unknown) => error);
    console.info(P, "caught step =", errorStep(caught), "code =", errorCode(caught));
    expect(caught).toBe(rejected);
    reportShownError(caught, "play");

    console.info(P, "sent =", JSON.stringify(sent.map((s) => s.tags)));
    expect(sent).toEqual([{ error: rejected, tags: { shown: "play", step: "set_queue", code: "audio_playback_failed" } }]);
  });

  it("keeps the innermost step, tags a thrown string, and passes a value through untouched", async () => {
    const inner = await withStep("outer", withStep("track_files", Promise.reject(new Error("LIBRARY_NOT_OPEN")))).catch((e: unknown) => e);
    expect(errorStep(inner)).toBe("track_files");
    const fromString = await withStep("register", Promise.reject("bad")).catch((e: unknown) => e);
    expect(fromString).toBeInstanceOf(Error);
    expect((fromString as Error).message).toBe("bad");
    expect(errorStep(fromString)).toBe("register");
    await expect(withStep("cover", Promise.resolve(42))).resolves.toBe(42);
    expect(errorStep(new Error("plain"))).toBeUndefined();
    expect(errorCode(new Error("plain"))).toBeUndefined();
    expect(errorCode(nativeRejection("E_SQLITE", "x"))).toBe("e_sqlite");
  });

  it("goes nowhere with reporting off, and never throws into the screen", () => {
    expect(() => reportShownError(new Error("boom"), "play")).not.toThrow();
    setCaughtErrorSink(() => {
      throw new Error("sink broke");
    });
    expect(() => reportShownError(new Error("boom"), "queue")).not.toThrow();
  });

  it("@bugfix @regression-proof is captured by the phone reporter with its tags only while it is on", async () => {
    const reporting = createReactNativeReporting({ dsn: DSN, release: "0.1.109", app: "parrot", platform: "phone" });
    reportShownError(new Error("before opt-in"), "play");
    expect(sdk.captureException).not.toHaveBeenCalled();
    await reporting.setEnabled(true);
    const failure = await withStep("set_queue", Promise.reject(nativeRejection("audio_playback_failed", "x"))).catch((e: unknown) => e);
    reportShownError(failure, "play");
    reportCaughtError(new Error("guard"), "section");
    console.info(P, "captures =", JSON.stringify(sdk.captureException.mock.calls.map((call) => call[1])));
    expect(sdk.captureException).toHaveBeenNthCalledWith(1, failure, { tags: { shown: "play", step: "set_queue", code: "audio_playback_failed" } });
    expect(sdk.captureException).toHaveBeenNthCalledWith(2, expect.any(Error), { tags: { guard: "section" } });
    await reporting.setEnabled(false);
    reportShownError(new Error("after opt-out"), "play");
    expect(sdk.captureException).toHaveBeenCalledTimes(2);
  });
});

describe("the scrubber", () => {
  it("@bugfix @regression-proof keeps the shown, step and code tags as fixed words, and drops anything else", () => {
    const event = (tags: Record<string, unknown>) => ({
      event_id: "abcdef0123456789abcdef0123456789",
      level: "error",
      exception: { values: [{ type: "Error", value: "Player released" }] },
      tags,
    });
    const kept = scrubErrorEvent(event({ app: "parrot", platform: "phone", shown: "play", step: "set_queue", code: "audio_playback_failed", trackId: "tr-1" })) as {
      tags?: Record<string, string>;
    };
    console.info(P, "kept tags =", JSON.stringify(kept.tags));
    expect(kept.tags).toEqual({ app: "parrot", platform: "phone", shown: "play", step: "set_queue", code: "audio_playback_failed" });
    const odd = scrubErrorEvent(event({ shown: "Hollow Machine", step: "/data/user/0/x", code: "req_0f3a9c2b-1d4e-4c5a-9b7e-123456789abc" })) as object;
    expect(odd).not.toHaveProperty("tags");
  });
});
