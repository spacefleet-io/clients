/**
 * @test-id PARROT-DESKTOP-FAILED-PUBLISH-001
 * @level unit (the reload is the only fake)
 * @req REL-LOG-06[parrot]
 * @bugfix @regression-proof Bugsink PARROT-DESKTOP-28 (0.1.187, 2026-12-30): the computer went to sleep while the paused
 *   song was being saved to the library. The server had stored it, the answer was lost, and on wake "fetch failed" was
 *   sent as an error report. A save without an answer stays in the log file; one the server refused is reported.
 */
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@space/shared/api";
import { createFailRead } from "@space/desktop-shell/app-main";
import { failedPublish } from "../src/main/failedPublish";

const SUITE = "[failed-publish]";
const LINE = "[home] could not publish song 1 of 1";

const run = async (error: unknown) => {
  const log = vi.fn();
  const fail = vi.fn();
  const reload = vi.fn(async () => ({ ok: false as const, error: "fetch failed" }));
  const result = await failedPublish({ failRead: createFailRead({ log, fail }), reload }, { label: "home", what: "song 1 of 1", error });
  console.info(SUITE, JSON.stringify({ result, logged: log.mock.calls, reported: fail.mock.calls }));
  expect(reload).toHaveBeenCalledOnce();
  return { result, logged: log.mock.calls.flat(), reported: fail.mock.calls.flat() };
};

describe(SUITE, () => {
  it("keeps a save whose answer was lost out of the reports and tells the window", async () => {
    expect(await run(new TypeError("fetch failed"))).toEqual({
      result: { ok: false, error: "fetch failed", unreachable: true },
      logged: [`${LINE} (server not reached): fetch failed`],
      reported: [],
    });
  });

  it("reports a save the server refused", async () => {
    const error = new ApiError(409, { error: "version_conflict" });
    expect(await run(error)).toEqual({ result: { ok: false, error: error.message }, logged: [], reported: [`${LINE}: ${error.message}`] });
  });
});
