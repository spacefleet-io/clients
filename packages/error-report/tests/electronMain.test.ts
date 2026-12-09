/**
 * @test-id error-report-electron-main
 * @level unit
 *
 * The Electron main adapter: init runs once per process, turning reporting off
 * gates everything, and only plain error events may leave through the transport.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ init: [] as any[], sent: [] as any[], messages: [] as any[] }));

vi.mock("@sentry/electron/main", () => ({
  init: (options: unknown) => calls.init.push(options),
  captureMessage: (message: unknown, context: unknown) => calls.messages.push([message, context]),
  captureException: (error: unknown, context: unknown) => calls.messages.push([error, context]),
  IPCMode: { Classic: 2 },
  makeElectronTransport: () => ({
    send: async (envelope: unknown) => {
      calls.sent.push(envelope);
      return { statusCode: 200 };
    },
    flush: async () => true,
  }),
}));

import { createElectronMainReporting, onlyErrorEvents } from "../src/electronMain";
import { createReportTrail, setReportDetail, setReportTrail } from "../src/reportDetails";
import { reportLogLine, setLogReportSink } from "../src/logReports";

const DSN = "https://key@errors.example.test/1";
const APPS = "[badger-desktop]";

beforeEach(() => {
  calls.init.length = 0;
  calls.sent.length = 0;
  calls.messages.length = 0;
  setLogReportSink(undefined);
});

const eventItem = [{ type: "event" }, { message: "x" }];
const replayItem = [{ type: "replay_event" }, { urls: ["/Users/chris/secret"] }];
const attachment = [{ type: "attachment" }, "bytes"];

describe("electron main reporting", () => {
  // @req REL-LOG-06[badger-desktop]
  it(`@req REL-LOG-06${APPS} initialises the SDK once, however often the user toggles`, async () => {
    const reporting = createElectronMainReporting({ dsn: DSN, release: "1.0.0" });
    expect(calls.init).toHaveLength(0);
    await reporting.setEnabled(true);
    await reporting.setEnabled(false);
    await reporting.setEnabled(true);
    console.info("[electron-main-test] init calls after on/off/on =", calls.init.length);
    expect(calls.init).toHaveLength(1);
    expect(reporting.isEnabled()).toBe(true);
  });

  // @req REL-LOG-06[badger-desktop]
  it(`@req REL-LOG-06${APPS} sends only error events, and nothing at all while off`, async () => {
    const reporting = createElectronMainReporting({ dsn: DSN, release: "1.0.0" });
    await reporting.setEnabled(true);
    const options = calls.init[0];
    const transport = options.transport({});
    const envelope = [{ event_id: "e1" }, [eventItem, replayItem, attachment]];

    await transport.send(envelope);
    expect(calls.sent).toHaveLength(1);
    expect(calls.sent[0][1]).toEqual([eventItem]);

    await reporting.setEnabled(false);
    await transport.send(envelope);
    console.info("[electron-main-test] sends after opt-out =", calls.sent.length - 1);
    expect(calls.sent).toHaveLength(1);
    expect(options.beforeSend({ message: "x" }, {})).toBeNull();
  });

  // @req REL-LOG-06[badger-desktop]
  it(`@req REL-LOG-06${APPS} keeps working after a failed start`, async () => {
    const reporting = createElectronMainReporting({ dsn: "not a dsn", release: "1.0.0" });
    await reporting.setEnabled(true);
    expect(calls.init).toHaveLength(0);
    await expect(reporting.setEnabled(false)).resolves.toBeUndefined();
  });

  // @req REL-LOG-06[badger-desktop,parrot]
  it(`@req REL-LOG-06${APPS} adds the app's log lines and device facts to a report, a window's screen kept`, async () => {
    const trail = createReportTrail();
    trail.record("warn", "library", "sync failed code=UNAVAILABLE");
    setReportTrail(trail);
    setReportDetail("arch", "x64");
    setReportDetail("screen", "settings");
    const reporting = createElectronMainReporting({ dsn: DSN, release: "1.0.0" });
    await reporting.setEnabled(true);
    const fromWindow = { message: "boom", contexts: { spacefleet: { screen: "library/details" } } };
    const sent = calls.init[0].beforeSend(fromWindow, {});
    console.info(`[electron-main-test] phase=details sent=${JSON.stringify(sent)}`);
    setReportTrail(undefined);
    setReportDetail("arch", undefined);
    setReportDetail("screen", undefined);
    expect(sent.contexts.spacefleet).toEqual({ screen: "library/details", arch: "x64" });
    expect(sent.breadcrumbs.values.map((c: { message: string }) => c.message)).toEqual(["[library] sync failed code=UNAVAILABLE"]);
  });

  // @req REL-LOG-06[badger-desktop,parrot]
  it(`@req REL-LOG-06[badger-desktop,parrot] reports main's warning lines only while reporting is on, again after a resume`, async () => {
    const reporting = createElectronMainReporting({ dsn: DSN, release: "1.0.0" });
    reportLogLine("warn", "playback", "before opt in");
    await reporting.setEnabled(true);
    reportLogLine("warn", "playback", "audio track switch failed");
    await reporting.setEnabled(false);
    reportLogLine("warn", "playback", "while off");
    await reporting.setEnabled(true);
    reportLogLine("warn", "playback", "audio track switch failed");
    console.info("[electron-main-test] log line reports =", JSON.stringify(calls.messages));
    expect(calls.messages).toEqual([
      ["[playback] audio track switch failed", { level: "warning", fingerprint: ["playback", "audio track switch failed"] }],
      ["[playback] audio track switch failed", { level: "warning", fingerprint: ["playback", "audio track switch failed"] }],
    ]);
    await reporting.setEnabled(false);
  });

  it("drops an envelope with no error event", () => {
    expect(onlyErrorEvents([{}, [replayItem, attachment]] as any)).toBeUndefined();
  });
});
