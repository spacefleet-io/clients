/**
 * @test-id runtime-host-health-failure-code
 * @level unit
 *
 * @bugfix @regression-proof BADGER-DESKTOP-19: a reported `[runtime-guardian] health check failed` line keeps only its
 * code fields, scrubbed (REL-LOG-06). The runtime's state rode in `code` as `runtime_D`, which the scrubber redacts
 * (a lowercase word with a capital), so the report arrived as `code=<redacted>` and could not say what the runtime
 * was doing. Every state of every platform must reach Bugsink as a readable code.
 */
import { describe, expect, it } from "vitest";
import { logReportLineOf } from "@space/error-report/log-reports";
import { scrubLogLine } from "@space/error-report/report-details";
import { healthFailureCode } from "../src/guardian";

const reported = (diagnostics: Record<string, unknown> | null): string =>
  scrubLogLine(logReportLineOf("health check failed", { code: healthFailureCode(diagnostics), runtimePid: 4242 })!);

describe("@bugfix @regression-proof guardian health-failure code survives the report scrubber (BADGER-DESKTOP-19)", () => {
  it.each([
    ["linux main thread in uninterruptible I/O", { platform: "linux", alive: true, state: "D" }, "runtime_disk_wait"],
    ["linux main thread on CPU", { platform: "linux", alive: true, state: "R" }, "runtime_running"],
    ["linux main thread asleep", { platform: "linux", alive: true, state: "S" }, "runtime_sleeping"],
    ["linux tracing stop", { platform: "linux", alive: true, state: "t" }, "runtime_traced"],
    ["macOS ps stat with flags", { platform: "darwin", state: "Ss" }, "runtime_sleeping"],
    ["macOS uninterruptible wait", { platform: "darwin", state: "U+" }, "runtime_disk_wait"],
    ["windows not responding", { platform: "win32", state: "not-responding" }, "runtime_not-responding"],
    ["windows running", { platform: "win32", state: "running" }, "runtime_running"],
    ["dead pid", { platform: "linux", alive: false }, "runtime_dead"],
    ["dump timed out", { error: "diagnostics timed out after 10000 ms" }, "runtime_dump_failed"],
    ["unknown state letter", { platform: "linux", alive: true, state: "Q" }, "runtime_state_unknown"],
    ["no pid", null, "runtime_pid_unknown"],
  ])("%s → %s", (_label, diagnostics, code) => {
    const line = reported(diagnostics as Record<string, unknown> | null);
    console.info(`[runtime-host-health-failure-code] ${JSON.stringify(diagnostics)} -> ${line}`);
    expect(line).toBe(`health check failed code=${code}`);
  });
});
