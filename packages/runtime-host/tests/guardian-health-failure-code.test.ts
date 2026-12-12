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
import { healthFailureCall, healthFailureCode, healthProbeOutcome } from "../src/guardian";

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

/**
 * @bugfix @regression-proof BADGER-DESKTOP-31: one probe missed three minutes after a 23 h system sleep and the report
 * said only `code=runtime_sleeping`, the runtime's state read after the miss, so it could not say whether the runtime
 * did not answer or the guardian's own loop fired the abort late. How the probe failed now rides in `errorCode`.
 */
describe("@bugfix @regression-proof guardian health-failure outcome survives the report scrubber (BADGER-DESKTOP-31)", () => {
  it.each([
    ["refused at once", 3, 2000, "probe_error"],
    ["abort on time", 2004, 2000, "probe_timeout"],
    ["abort a little late (timer jitter)", 2900, 2000, "probe_timeout"],
    ["abort 3 s late: the guardian's loop was blocked", 5000, 2000, "guardian_late"],
    ["load-scaled timeout, on time", 9990, 10_000, "probe_timeout"],
  ])("%s → %s", (_label, probeMs, timeoutMs, outcome) => {
    const line = scrubLogLine(
      logReportLineOf("health check failed", {
        errorCode: healthProbeOutcome(probeMs, timeoutMs),
        code: healthFailureCode({ platform: "linux", alive: true, state: "S" }),
        probeMs,
      })!,
    );
    console.info(`[runtime-host-health-failure-outcome] probeMs=${probeMs} timeoutMs=${timeoutMs} -> ${line}`);
    expect(line).toBe(`health check failed errorCode=${outcome} code=runtime_sleeping`);
  });
});

/**
 * @bugfix @regression-proof BADGER-DESKTOP-32: one probe missed and the report said `code=runtime_disk_wait`: the
 * runtime's main thread was blocked on disk, but the report could not say in which call. The Linux dump reads the
 * syscall (with its file) and the kernel wait; the report now keeps the syscall's name and the wait, never the file.
 */
describe("@bugfix @regression-proof guardian health-failure call survives the report scrubber (BADGER-DESKTOP-32)", () => {
  it.each([
    [
      "fsync of a WAL file on btrfs",
      { platform: "linux", alive: true, state: "D", syscall: "fsync /home/someone/.local/share/SpaceFleet/runtime/runtime_jobs.db-wal", wchan: "btrfs_sync_file" },
      "health check failed errorCode=probe_timeout causeName=fsync causeCode=btrfs_sync_file code=runtime_disk_wait",
    ],
    [
      "read of a page from a slow disk, file unresolved",
      { platform: "linux", alive: true, state: "D", syscall: "read fd=27", wchan: "folio_wait_bit_common" },
      "health check failed errorCode=probe_timeout causeName=read causeCode=folio_wait_bit_common code=runtime_disk_wait",
    ],
    [
      "syscall not in the name table, digits spelled out",
      { platform: "linux", alive: true, state: "D", syscall: "syscall_137", wchan: "0" },
      "health check failed errorCode=probe_timeout causeName=syscall_onethreeseven code=runtime_disk_wait",
    ],
    [
      "ext4 journal commit",
      { platform: "linux", alive: true, state: "D", syscall: "fdatasync fd=12", wchan: "jbd2_log_wait_commit" },
      "health check failed errorCode=probe_timeout causeName=fdatasync causeCode=jbdtwo_log_wait_commit code=runtime_disk_wait",
    ],
    [
      "windows dump has neither",
      { platform: "win32", state: "not-responding" },
      "health check failed errorCode=probe_timeout code=runtime_not-responding",
    ],
    ["dead pid", { platform: "linux", alive: false }, "health check failed errorCode=probe_timeout code=runtime_dead"],
    [
      "a wchan that is not a kernel word is dropped",
      { platform: "linux", alive: true, state: "D", syscall: "running", wchan: "/tmp/Some Title.mkv" },
      "health check failed errorCode=probe_timeout causeName=running code=runtime_disk_wait",
    ],
  ])("%s", (_label, diagnostics, expected) => {
    const call = healthFailureCall(diagnostics);
    const line = scrubLogLine(
      logReportLineOf("health check failed", {
        errorCode: healthProbeOutcome(2004, 2000),
        code: healthFailureCode(diagnostics),
        causeName: call.syscall,
        causeCode: call.wait,
        diagnostics,
      })!,
    );
    console.info(`[runtime-host-health-failure-call] ${JSON.stringify(diagnostics)} -> ${line}`);
    expect(line).toBe(expected);
  });
});
