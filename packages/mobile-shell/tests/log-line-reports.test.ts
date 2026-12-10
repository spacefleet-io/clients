/**
 * @test-id MOBILE-SHELL-LOG-REPORTS-001
 * @level unit
 *
 * @why REL-LOG-06 (Chris 2026-12-08): with error reports on, each warning and error line of the phone and TV apps is
 *   reported on its own, not only crashes; one recurring line is one Bugsink issue whatever its other fields hold.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLogReportSink } from "@space/error-report/log-reports";
import { createFounderWatch, logFounderEvent } from "../src/founder";
import { scopeLogger } from "../src/logger";

vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) } }));
vi.mock("@space/shared/api", () => ({ getFounderStatus: vi.fn(), markFounderNoticeSeen: vi.fn() }));

const SUITE = "[mobile-log-line-reports]";

afterEach(() => setLogReportSink(undefined));

describe("phone and TV: warning and error lines", () => {
  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("@req REL-LOG-06[badger-mobile,badger-tv,parrot] reports each warn and error line: its event, its code fields and its error", () => {
    const reported: unknown[] = [];
    setLogReportSink((level, scope, line, error) => void reported.push([level, scope, line, error]));
    const log = scopeLogger("player");
    const failure = new Error("no track");
    log.debug("player.tick");
    log.info("player.started", { title: "Secret Film" });
    log.warn("player.audio_switch_failed", { status: 500, title: "Secret Film" });
    log.error("player.subtitle_failed", { err: failure });
    console.info(SUITE, "phase=reported", JSON.stringify(reported));
    expect(reported).toEqual([
      ["warning", "player", "player.audio_switch_failed status=500", undefined],
      ["error", "player", "player.subtitle_failed", failure],
    ]);
  });

  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("@req REL-LOG-06[badger-mobile,badger-tv,parrot] reports nothing while error reports are off", () => {
    const reported: unknown[] = [];
    setLogReportSink((...args) => void reported.push(args));
    setLogReportSink(undefined);
    scopeLogger("player").error("player.subtitle_failed");
    console.info(SUITE, "phase=off", reported.length);
    expect(reported).toHaveLength(0);
  });
});

describe("phone and TV: ordinary lines are not warnings", () => {
  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("@req REL-LOG-06[badger-mobile,badger-tv,parrot] the founder status read at every start is not reported; a failed read is", () => {
    const reported: unknown[] = [];
    setLogReportSink((level, scope, line) => void reported.push([level, scope, line]));
    logFounderEvent("founder.account", { had: true });
    logFounderEvent("founder.status", { founder: false, since: null, noticePending: false, announced: false, seenUnsent: false });
    logFounderEvent("founder.seen.sent", {});
    logFounderEvent("founder.status.failed", { error: "offline" });
    console.info(SUITE, "phase=founder", JSON.stringify(reported));
    expect(reported).toEqual([["warning", "founder", "founder.status.failed"]]);
  });

  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("@req REL-LOG-06[badger-mobile,badger-tv,parrot] a founder read that never reached the server is not reported; a server error is", async () => {
    // Bugsink BADGER-MOBILE-6 (2026-12-10): a phone back from sleep before its network reconnected reported its reads.
    const reported: unknown[] = [];
    setLogReportSink((level, scope, line) => void reported.push([level, scope, line]));
    const failures = [new TypeError("Network request failed"), new Error("server answered 500")];
    const watch = createFounderWatch({
      fetchStatus: () => Promise.reject(failures.shift()),
      markSeen: () => Promise.resolve(),
      throttleMs: 0,
      log: logFounderEvent,
    });
    await watch.refresh("token", { force: true });
    console.info(SUITE, "phase=founder-offline", JSON.stringify(reported));
    expect(reported).toEqual([]);
    await watch.refresh("token", { force: true });
    console.info(SUITE, "phase=founder-server-error", JSON.stringify(reported));
    expect(reported).toEqual([["warning", "founder", "founder.status.failed"]]);
  });
});
