/**
 * @test-id MOBILE-SHELL-API-FAILURE-001
 * @level unit
 *
 * @why REL-LOG-31: the phone apps write one device log line per failed API call with the status, code and the
 *   server's request id; the error log "Send feedback" can attach keeps the line but never the request id (the
 *   REL-LOG-06 scrubber redacts the line's fields), so the id never leaves the device.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@space/shared/api";
import { logApiFailuresOnDevice } from "../src/apiFailureLog";
import { readErrorLog, scopeLogger } from "../src/logger";
import { setLogReportSink } from "@space/error-report/log-reports";

const SUITE = "mobile-api-failure-log";
const log = (testId: string, phase: string, data?: unknown) =>
  console.info(`[${SUITE}] ${testId} ${phase}`, data === undefined ? "" : JSON.stringify(data));

const REQUEST_ID = "3f2c9a1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b";

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
});

describe("phone: a failed API call's local line", () => {
  /** @req REL-LOG-31[badger-mobile,badger-tv,parrot,parrot-tv] */
  it("goes to the device log with the request id, and to the feedback error log without it", () => {
    const testId = "MOBILE-SHELL-API-FAILURE-001a";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stop = logApiFailuresOnDevice();
    void new ApiError(409, { error: "version_conflict", version: 15 }, REQUEST_ID);
    const deviceLines = warn.mock.calls.map((call) => call.map(String).join(" "));
    const feedbackLog = readErrorLog();
    log(testId, "lines", { deviceLines, feedbackLog });
    expect(deviceLines).toContain(
      `[WARN] [api] call.failed {"status":409,"code":"version_conflict","requestId":"${REQUEST_ID}"}`
    );
    expect(feedbackLog).toContain("[WARN] [api] call.failed");
    expect(feedbackLog).not.toContain(REQUEST_ID);
  });

  /**
   * @bugfix @regression-proof Bugsink BADGER-MOBILE-2/3 (2026-12-09): with error reports on, the 426 that makes a v4
   *   phone convert its library and the 409 it resends after each became a Bugsink issue and paged the alert room.
   * @req REL-LOG-31[badger-mobile,badger-tv,parrot,parrot-tv]
   */
  it("is never reported on its own, while another warning line still is", () => {
    const testId = "MOBILE-SHELL-API-FAILURE-001b";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const reported: string[] = [];
    setLogReportSink((level, scope, line) => void reported.push(`${level} [${scope}] ${line}`));
    try {
      stop = logApiFailuresOnDevice();
      void new ApiError(426, { error: "app_update_required", reason: "library_op_stream", opStreamVersion: 4 }, REQUEST_ID);
      void new ApiError(409, { error: "version_conflict", version: 15 }, REQUEST_ID);
      scopeLogger("library").warn("sync.failed", { code: "x" });
      const deviceLines = warn.mock.calls.map((call) => call.map(String).join(" "));
      log(testId, "state", { reported, deviceLines });
      expect(reported).toEqual(["warning [library] sync.failed code=x"]);
      expect(deviceLines.filter((line) => line.startsWith("[WARN] [api] call.failed"))).toHaveLength(2);
    } finally {
      setLogReportSink(undefined);
    }
  });
});

describe("phone: the feedback log", () => {
  /** @req UX-SUP-02[badger-mobile,parrot] */
  it("carries the app's info lines in production builds too, scrubbed, and never debug lines", () => {
    const testId = "MOBILE-SHELL-API-FAILURE-001c";
    const logger = scopeLogger("player");
    logger.debug("frame.drawn");
    logger.info("track.picked", { audioSource: "original", file: "/storage/emulated/0/Movies/Secret Film.mkv" });
    const feedbackLog = readErrorLog();
    log(testId, "log", { feedbackLog });
    expect(feedbackLog).toContain("[INFO] [player] track.picked audioSource=original file=<path>");
    expect(feedbackLog).not.toContain("frame.drawn");
    expect(feedbackLog).not.toContain("Secret Film");
  });
});
