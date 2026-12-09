/**
 * @test-id error-report-log-reports
 * @level unit
 *
 * With error reports on, every warning and error line a client logs is reported (Chris 2026-12-08): scrubbed, one
 * Bugsink issue per distinct line, once per run and at most a few lines per run, never the reporter's own lines.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLogReportSink,
  logReportFingerprint,
  MAX_LOG_REPORTS_PER_RUN,
  reportLogLine,
  setLogReportSink,
  type LogReportContext,
} from "../src/logReports";
import { scrubErrorEvent } from "../src/scrub";

const APPS = "[badger-desktop,badger-mobile,badger-tv,parrot]";

type Captured = { kind: "message" | "exception"; value: unknown; context: LogReportContext };

const capturing = (max?: number) => {
  const captured: Captured[] = [];
  const sink = createLogReportSink(
    {
      captureMessage: (value, context) => captured.push({ kind: "message", value, context }),
      captureException: (value, context) => captured.push({ kind: "exception", value, context }),
    },
    max === undefined ? {} : { max },
  );
  setLogReportSink(sink);
  return captured;
};

afterEach(() => setLogReportSink(undefined));

describe("log line reports", () => {
  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} sends nothing while reporting is off`, () => {
    const sink = vi.fn();
    setLogReportSink(sink);
    setLogReportSink(undefined);
    reportLogLine("warn", "playback", "audio track switch failed");
    console.info("[log-reports-test] sink calls with reporting off =", sink.mock.calls.length);
    expect(sink).not.toHaveBeenCalled();
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} reports a warning line as a warning and an error line as an error, grouped by scope and line`, () => {
    const captured = capturing();
    reportLogLine("warn", "playback", "audio track switch failed code=E_TRACK status=500");
    reportLogLine("error", "subtitles", "subtitle fetch failed event=subtitle.fetch");
    console.info("[log-reports-test] captured", JSON.stringify(captured));
    expect(captured).toEqual([
      {
        kind: "message",
        value: "[playback] audio track switch failed code=E_TRACK status=500",
        context: { level: "warning", fingerprint: ["playback", "audio track switch failed code=E_TRACK status=<n>"] },
      },
      {
        kind: "message",
        value: "[subtitles] subtitle fetch failed event=subtitle.fetch",
        context: { level: "error", fingerprint: ["subtitles", "subtitle fetch failed event=subtitle.fetch"] },
      },
    ]);
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} makes lines that only differ by a number one issue, sent once per run`, () => {
    const captured = capturing();
    reportLogLine("warn", "playback", "playback ended early at 41 of 45 min");
    reportLogLine("warn", "playback", "playback ended early at 12 of 30 min");
    console.info("[log-reports-test] reports for two lines differing by numbers =", captured.length);
    expect(captured).toHaveLength(1);
    expect(logReportFingerprint("playback", "ended at 41 of 45")).toEqual(["playback", "ended at <n> of <n>"]);
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} scrubs paths and titles out of a line before it is reported`, () => {
    const captured = capturing();
    reportLogLine("error", "library", `could not open /home/nadege/Videos/Show.S01E02.mkv for "Secret Title"`);
    const message = String(captured[0]?.value);
    console.info("[log-reports-test] scrubbed message =", message);
    expect(message).not.toContain("nadege");
    expect(message).not.toContain("Secret Title");
    expect(message).not.toContain("Show.S01E02");
    expect(captured[0]?.context.fingerprint.join(" ")).not.toContain("nadege");
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} stops after the per-run cap and says so once`, () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const captured = capturing(3);
    for (const word of ["alpha", "beta", "gamma", "delta", "epsilon"]) reportLogLine("warn", "app", `step ${word} failed`);
    const notes = info.mock.calls.filter(([line]) => String(line).includes("capped at 3")).length;
    info.mockRestore();
    console.info("[log-reports-test] reports with cap 3 after 5 distinct lines =", captured.length, "cap notes =", notes);
    expect(captured).toHaveLength(3);
    expect(notes).toBe(1);
    expect(MAX_LOG_REPORTS_PER_RUN).toBe(25);
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} reports a line logged with an Error as that error, so the stack comes along`, () => {
    const captured = capturing();
    const error = new TypeError("cannot read track list");
    reportLogLine("error", "playback", "audio track switch failed", error);
    console.info("[log-reports-test] kind for a line with an error =", captured[0]?.kind);
    expect(captured[0]).toEqual({
      kind: "exception",
      value: error,
      context: { level: "error", fingerprint: ["playback", "audio track switch failed"] },
    });
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} never reports the reporter's own lines`, () => {
    const captured = capturing();
    reportLogLine("error", "error-report", "could not apply the stored answer");
    reportLogLine("warn", "window", "[error-report] could not read the answer; reporting stays off");
    console.info("[log-reports-test] reports for own lines =", captured.length);
    expect(captured).toHaveLength(0);
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} never throws into the logger and ignores a line logged while reporting one`, () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setLogReportSink(() => {
      throw new Error("sdk broke");
    });
    expect(() => reportLogLine("error", "app", "anything")).not.toThrow();
    const nested = vi.fn();
    setLogReportSink((level, scope, line) => {
      nested(line);
      reportLogLine(level === "warning" ? "warn" : "error", scope, `${line} again`);
    });
    reportLogLine("warn", "app", "outer");
    warn.mockRestore();
    console.info("[log-reports-test] nested sink calls =", nested.mock.calls.map(([line]) => line));
    expect(nested.mock.calls).toEqual([["outer"]]);
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} uses a safe scope name and drops an unknown one`, () => {
    const captured = capturing();
    reportLogLine("warn", "/home/nadege", "scan stalled");
    console.info("[log-reports-test] fingerprint for an odd scope =", captured[0]?.context.fingerprint);
    expect(captured[0]?.context.fingerprint).toEqual(["app", "scan stalled"]);
  });

  // @req REL-LOG-06[badger-desktop,badger-mobile,badger-tv,parrot]
  it(`@req REL-LOG-06${APPS} keeps the fingerprint through the report scrubber`, () => {
    const event = scrubErrorEvent({
      event_id: "abcdef0123456789abcdef0123456789",
      level: "warning",
      message: "[playback] audio track switch failed",
      fingerprint: ["playback", "audio track switch failed", "/home/nadege/x.mkv"],
    });
    console.info("[log-reports-test] scrubbed fingerprint =", event?.fingerprint);
    expect(event?.fingerprint?.slice(0, 2)).toEqual(["playback", "audio track switch failed"]);
    expect(JSON.stringify(event)).not.toContain("nadege");
    expect(event?.level).toBe("warning");
  });
});
