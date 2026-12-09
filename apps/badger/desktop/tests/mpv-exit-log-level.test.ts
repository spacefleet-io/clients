/**
 * @bugfix mpv-clean-exit-reported-as-warning
 * @regression-proof
 *
 * Bugsink BADGER-DESKTOP-6 (release 0.1.149, 2026-12-09): with error reports on, every warn line is a report
 * (REL-LOG-06, since 2026-12-08). UnixSocketMpvClient logged every mpv exit at warn, so a viewer quitting mpv
 * (end-file reason=quit, then exit code 0) sent "[mpv-external-client] process exited code=0" to Bugsink and
 * posted an alert. A clean exit, and the app's own SIGTERM after a quit, now log at info; a failing exit (non-zero
 * code, or a signal nobody asked for) still warns and is reported.
 *
 * Real processes on purpose: the exit code and signal come from a real child, through the real logger proxy that
 * hands warn lines to the report sink.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setLogReportSink } from "@space/error-report/log-reports";
import { isExpectedMpvExit, UnixSocketMpvClient } from "../src/main/mpvSocketClient";

const TAG = "[mpv-exit-log-level]";

/**
 * Fake mpv: binds the IPC socket and, once the client's readiness probe has connected, exits with the given code or
 * kills itself with the given signal (the viewer quitting mpv, mpv failing, or crashing).
 */
const FAKE_MPV = `
const net = require("node:net");
const [socketPath, how] = process.argv.slice(1);
net.createServer(() => {
  if (how.startsWith("SIG")) process.kill(process.pid, how);
  else process.exit(Number(how));
}).listen(socketPath);
`;

const describeUnix = process.platform === "win32" ? describe.skip : describe;

describeUnix("mpv process exit log level (BADGER-DESKTOP-6)", () => {
  let dir: string | null = null;
  let reports: Array<{ level: string; scope: string; line: string }> = [];

  afterEach(() => {
    setLogReportSink(undefined);
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
    reports = [];
  });

  const runFakeMpvExit = async (how: string) => {
    dir = mkdtempSync(join(tmpdir(), "sf-mpv-exit-"));
    const socketPath = join(dir, "mpv.sock");
    setLogReportSink((level, scope, line) => {
      console.info(`${TAG} report level=${level} scope=${scope} line=${line}`);
      reports.push({ level, scope, line });
    });
    const client = new UnixSocketMpvClient();
    const exited = Promise.withResolvers<void>();
    client.on("exit", () => exited.resolve());
    const { socketReady } = await client.start({
      bin: process.execPath,
      args: ["-e", FAKE_MPV, socketPath, how],
      env: process.env,
      socketPath,
    });
    console.info(`${TAG} how=${how} socketReady=${socketReady}`);
    await exited.promise;
    await client.dispose();
    const exitReports = reports.filter((r) => r.scope === "mpv-external-client" && r.line.startsWith("process exited"));
    console.info(`${TAG} how=${how} all reports=${JSON.stringify(reports)} exit reports=${JSON.stringify(exitReports)}`);
    return exitReports;
  };

  it("@bugfix @regression-proof a clean exit (code 0, the viewer quit mpv) is not reported", async () => {
    expect(await runFakeMpvExit("0")).toEqual([]);
  });

  it("an exit with an error code still warns and is reported", async () => {
    expect(await runFakeMpvExit("1")).toEqual([
      { level: "warning", scope: "mpv-external-client", line: "process exited code=1" },
    ]);
  });

  it("a signal nobody asked for still warns and is reported", async () => {
    const exitReports = await runFakeMpvExit("SIGSEGV");
    expect(exitReports.map((r) => r.level)).toEqual(["warning"]);
  });
});

describe("isExpectedMpvExit", () => {
  it("is true for code 0 and for the app's own SIGTERM/SIGKILL after a quit, false for every fault", () => {
    const cases: Array<[number | null, NodeJS.Signals | null, boolean, boolean]> = [
      [0, null, false, true],
      [0, null, true, true],
      [null, "SIGTERM", true, true],
      [null, "SIGKILL", true, true],
      [null, "SIGTERM", false, false],
      [null, "SIGSEGV", true, false],
      [1, null, true, false],
      [2, null, false, false],
    ];
    for (const [code, signal, quitRequested, expected] of cases) {
      const got = isExpectedMpvExit(code, signal, quitRequested);
      console.info(`[isExpectedMpvExit] code=${code} signal=${signal} quitRequested=${quitRequested} -> ${got}`);
      expect(got).toBe(expected);
    }
  });
});
