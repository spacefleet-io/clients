/**
 * @test-id HANDOFF-STREAM-OPENED-001
 * @level unit
 * @bugfix @regression-proof handoff-load-failure-after-idle-check
 *
 * Why: mpv accepts `loadfile` before it opens the URL. The handoff took the accepted reply as a loaded stream, finished
 * before mpv reported the 404, and left a black idle player with the app window hidden.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  awaitHandoffLoadfile,
  awaitHandoffStreamOpened,
  classifyExternalLoadSignal,
  HANDOFF_UNCONFIRMED_LOAD_DEADLINE_MS,
  type ExternalLoadVerdict,
} from "../src";

const TAG = "[HANDOFF-STREAM-OPENED-001]";
const never = <T>() => new Promise<T>(() => {});

afterEach(() => vi.useRealTimers());

describe("the handoff waits for the stream, not only for the accepted loadfile", () => {
  it("a 404 reported after the accepted reply fails the handoff", async () => {
    let reportEndFile: (verdict: ExternalLoadVerdict) => void = () => {};
    const endFileFailure = new Promise<ExternalLoadVerdict>((resolve) => {
      reportEndFile = resolve;
    });
    const fileLoaded = never<void>();
    const swap = await awaitHandoffLoadfile({ reply: Promise.resolve({ error: "success", request_id: 1 }), fileLoaded, endFileFailure });
    console.info(TAG, "swap", JSON.stringify(swap));
    expect(swap).toMatchObject({ settledBy: "reply", verdict: { failed: false } });

    const opening = awaitHandoffStreamOpened({ fileLoaded, endFileFailure });
    reportEndFile(classifyExternalLoadSignal({ kind: "end_file", reason: "error", fileError: "loading failed" }));
    const opened = await opening;
    console.info(TAG, "opened", JSON.stringify(opened));
    expect(opened).toMatchObject({ failed: true, cause: "end_file_error" });
  });

  it("file-loaded lets the handoff go on", async () => {
    const opened = await awaitHandoffStreamOpened({ fileLoaded: Promise.resolve(), endFileFailure: never<ExternalLoadVerdict>() });
    console.info(TAG, "opened", JSON.stringify(opened));
    expect(opened.failed).toBe(false);
    expect(opened).not.toHaveProperty("unconfirmed");
  });

  it("no event at all does not hang the handoff: the idle-active check decides after the deadline", async () => {
    vi.useFakeTimers();
    const opening = awaitHandoffStreamOpened({ fileLoaded: never<void>(), endFileFailure: never<ExternalLoadVerdict>() });
    await vi.advanceTimersByTimeAsync(HANDOFF_UNCONFIRMED_LOAD_DEADLINE_MS);
    const opened = await opening;
    console.info(TAG, "opened", JSON.stringify(opened));
    expect(opened).toMatchObject({ failed: false, unconfirmed: true });
  });
});
