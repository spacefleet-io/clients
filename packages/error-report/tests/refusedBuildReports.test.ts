/**
 * @test-id error-report-refused-build
 * @level unit
 *
 * REL-LOG-06 (2026-12-10): a build the API refused with "please update" (REL-CD-29) sends no report. Every failure
 * after the refusal is that refusal, so before this one install below the floor opened nine Bugsink issues (the
 * failed call, the kept-key check, the library load, its retry...) and as many alert agents.
 */
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "@space/shared/api";
import { __resetAppVersionStateForTests } from "@space/shared/appVersion";
import { createLogReportSink, type LogReportContext } from "../src/logReports";
import { prepareReport } from "../src/reportDetails";

const P = "[refused-build-reports]";
const APPS = "[badger-desktop,badger-mobile,badger-tv,parrot]";

const refusal = { error: "app_update_required", app: "badger", platform: "desktop", version: "0.1.149", minVersion: "0.1.157" };

/** What the SDK sends: each capture goes through the adapters' `beforeSend`, `prepareReport`. */
const sdkThroughPrepareReport = () => {
  const sent: unknown[] = [];
  const send = (event: object) => {
    const out = prepareReport(event);
    if (out) sent.push(out);
  };
  const sink = createLogReportSink({
    captureMessage: (message: string, context: LogReportContext) => send({ level: context.level, message }),
    captureException: (error: unknown, context: LogReportContext) =>
      send({ level: context.level, exception: { values: [{ type: "Error", value: String(error) }] } }),
  });
  return { sent, sink };
};

afterEach(() => {
  __resetAppVersionStateForTests();
});

describe(`@req REL-LOG-06${APPS} a build refused with "please update" opens no Bugsink issue`, () => {
  it("reports a library failure while the build is accepted, and nothing once the API refused it", () => {
    const { sent, sink } = sdkThroughPrepareReport();
    sink("warning", "library", "[key] kept key not checked, the account's key probe could not be read: offline");
    console.info(`${P} phase=accepted sent=${sent.length}`);
    expect(sent).toHaveLength(1);

    const refused = new ApiError(426, refusal);
    sink("warning", "api", "[api] call failed code=app_update_required status=426");
    sink("warning", "library", "[key] kept key not checked, the account's key probe could not be read: library meta unavailable");
    sink("error", "library", "load failed", new Error("library meta unavailable"));
    expect(prepareReport({ level: "error", exception: { values: [{ type: "ApiError", value: refused.message }] } })).toBeNull();
    console.info(`${P} phase=refused sent=${sent.length}`);
    expect(sent).toHaveLength(1);
  });

  it("a 426 that is not the update refusal still reports", () => {
    const { sent, sink } = sdkThroughPrepareReport();
    void new ApiError(426, { error: "something_else" });
    sink("warning", "api", "[api] call failed code=something_else status=426");
    console.info(`${P} phase=other-426 sent=${sent.length}`);
    expect(sent).toHaveLength(1);
  });
});
