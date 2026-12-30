/**
 * @test-id DESKTOP-SHELL-FAIL-READ-001
 * @level unit
 * @req REL-LOG-06[parrot]
 * @bugfix @regression-proof Bugsink PARROT-DESKTOP-24 (0.1.187, 2026-12-29): Parrot's window came back while the
 *   computer had no network, and the check for a newer library ("fetch failed") was sent as an error report, which
 *   started an alert agent. A read that never reached the server stays in the log file; any other failure is reported.
 */
import { describe, expect, it } from "vitest";
import { ApiError } from "@space/shared/api";
import { createFailRead } from "../src/failRead";

const SUITE = "[fail-read]";
const LINE = "[library] focus: could not check for a newer library";

const run = (error: unknown) => {
  const logged: string[] = [];
  const reported: string[] = [];
  createFailRead({ log: (line) => logged.push(line), fail: (line) => reported.push(line) })(LINE, error);
  console.info(SUITE, JSON.stringify({ logged, reported }));
  return { logged, reported };
};

describe(SUITE, () => {
  it.each([
    new TypeError("fetch failed"),
    new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND api.example") }),
    new ApiError(0, { error: "no_response" }),
  ])("keeps a read that never reached the server out of the reports: %s", (error) => {
    expect(run(error)).toEqual({ logged: [`${LINE} (server not reached): ${error.message}`], reported: [] });
  });

  it.each([new ApiError(503, { error: "unavailable" }), new ApiError(0, { error: "request_timeout" }), new Error("file is not a database")])(
    "reports any other failure: %s",
    (error) => {
      expect(run(error)).toEqual({ logged: [], reported: [`${LINE}: ${error.message}`] });
    }
  );
});
