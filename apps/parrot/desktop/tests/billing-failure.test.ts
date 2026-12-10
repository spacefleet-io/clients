/**
 * @level unit
 * @req REL-LOG-06[parrot]
 * @bugfix @regression-proof Bugsink PARROT-DESKTOP-3 (0.1.145, 2026-12-10): the minute's account news read that never
 *   reached the server ("fetch failed": the computer's network) was reported as "[billing] notices failed", an error
 *   report and an alert agent for a computer that was offline for a moment. A call that never reached the server logs
 *   to `parrot-main.log` only and says so to the window; a refusal or any other failure is still a reported error.
 */
import { describe, expect, it } from "vitest";
import { ApiError } from "@space/shared/api";
import { billingFailure } from "../src/main/billingFailure";

const SUITE = "[parrot-billing-failure]";

describe(SUITE, () => {
  it("keeps a call that never reached the server out of the reports and marks it unreachable", () => {
    for (const error of [
      new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 1.2.3.4:443") }),
      new TypeError("fetch failed"),
      new ApiError(0, { error: "no_response" }),
    ]) {
      const failure = billingFailure("notices", error);
      console.info(SUITE, "offline", error.message, JSON.stringify(failure));
      expect(failure.reported).toBe(false);
      expect(failure.result).toMatchObject({ ok: false, unreachable: true });
      expect(failure.line).toMatch(/^\[billing\] notices could not reach the server: /);
    }
  });

  it("reports a refusal or any other failure, with its code and excess bytes", () => {
    const refused = billingFailure("plan", new ApiError(409, { error: "library_too_large", excessBytes: 2048 }));
    const broken = billingFailure("notices", new Error("Unexpected token < in JSON"));
    const busy = billingFailure("notices", new ApiError(503, {}));
    console.info(SUITE, "faults", JSON.stringify([refused, broken, busy]));
    expect(refused).toEqual({
      line: "[billing] plan failed: library_too_large",
      reported: true,
      result: { ok: false, code: "library_too_large", excessBytes: 2048 },
    });
    expect(broken).toEqual({
      line: "[billing] notices failed: request_failed (Unexpected token < in JSON)",
      reported: true,
      result: { ok: false, code: "request_failed" },
    });
    expect(busy).toMatchObject({ reported: true, result: { ok: false, code: "request_failed" } });
  });
});
