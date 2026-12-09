/**
 * @req REL-LOG-06[badger-desktop]
 * @why With error reports on, each warning and error line of the window is reported on its own (Chris 2026-12-08):
 *   a tester's audio, subtitle and cut-off problems reached Bugsink as nothing at all.
 */
import { afterEach, describe, expect, it } from "vitest";
import { setLogReportSink } from "@space/error-report/log-reports";
import { rendererLogger } from "../src/renderer/src/logger";

const P = "[badger-renderer-log-reports]";

afterEach(() => setLogReportSink(undefined));

describe("@req REL-LOG-06[badger-desktop] the window's warning and error lines", () => {
  it("reports each warn, error and fatal line under its scope with its code fields and its error, never other fields", () => {
    const reported: unknown[] = [];
    setLogReportSink((level, scope, line, error) => void reported.push([level, scope, line, error]));
    const log = rendererLogger.child({ scope: "player" });
    const failure = new Error("no track");
    log.info("player: started");
    log.warn({ code: "E_TRACK", title: "Secret Film" }, "player: audio switch failed");
    log.error({ err: failure }, "player: subtitle load failed");
    rendererLogger.fatal("window: gone");
    console.info(P, "phase=reported", JSON.stringify(reported));
    expect(reported).toEqual([
      ["warning", "player", "player: audio switch failed code=E_TRACK", undefined],
      ["error", "player", "player: subtitle load failed", failure],
      ["error", "renderer", "window: gone", undefined],
    ]);
  });

  it("reports nothing while reports are off", () => {
    const reported: unknown[] = [];
    setLogReportSink((...args) => void reported.push(args));
    setLogReportSink(undefined);
    rendererLogger.child({ scope: "player" }).error("player: subtitle load failed");
    console.info(P, "phase=off", reported.length);
    expect(reported).toHaveLength(0);
  });
});
