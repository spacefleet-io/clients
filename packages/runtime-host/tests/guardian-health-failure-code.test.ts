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
import { healthFailureCall, healthFailureCode, healthProbeOutcome, stallWorkCode, streakCpuWord } from "../src/guardian";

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
 * syscall (with its file) and the kernel wait; the report keeps the syscall's name, the wait, and the file only when it
 * is one of the runtime's own fixed names (BADGER-DESKTOP-55), never any other path.
 */
describe("@bugfix @regression-proof guardian health-failure call survives the report scrubber (BADGER-DESKTOP-32)", () => {
  it.each([
    [
      "fsync of a WAL file on btrfs",
      { platform: "linux", alive: true, state: "D", syscall: "fsync /home/someone/.local/share/SpaceFleet/runtime/runtime_jobs.db-wal", wchan: "btrfs_sync_file" },
      "health check failed errorCode=probe_timeout causeName=fsync_runtime_jobs_wal causeCode=btrfs_sync_file code=runtime_disk_wait",
    ],
    [
      "write to a library group's WAL",
      { platform: "linux", alive: true, state: "D", syscall: "pwrite64 /home/someone/library/library.core.sqlite-wal", wchan: "btrfs_buffered_write" },
      "health check failed errorCode=probe_timeout causeName=pwritesixfour_library_core_wal causeCode=btrfs_buffered_write code=runtime_disk_wait",
    ],
    [
      "write to the user's own file: the file is left out",
      { platform: "linux", alive: true, state: "D", syscall: "pwrite64 /home/someone/Some Title.sqlite", wchan: "btrfs_buffered_write" },
      "health check failed errorCode=probe_timeout causeName=pwritesixfour causeCode=btrfs_buffered_write code=runtime_disk_wait",
    ],
    [
      "blocked in a page fault",
      { platform: "linux", alive: true, state: "D", syscall: "page_fault", wchan: "folio_wait_bit_common" },
      "health check failed errorCode=probe_timeout causeName=page_fault causeCode=folio_wait_bit_common code=runtime_disk_wait",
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

/**
 * @bugfix @regression-proof BADGER-DESKTOP-38: one probe missed with `code=runtime_running`: the runtime's main thread
 * ran on the CPU for over 2 s as an import finished uploading, and no report said in which work (the runtime's own
 * stall line stays in its local log). Once the streak ends the guardian logs `runtime stall ended` with the newest
 * work the runtime tracked across the stall as `code`; the report keeps it.
 */
describe("@bugfix @regression-proof recovered stall names its work in the report (BADGER-DESKTOP-38)", () => {
  it.each([
    ["commit step, upload still settling", [{ label: "step:upload", ageMs: 40_000 }, { label: "step:commit", ageMs: 2_300 }], "step_commit"],
    ["a synchronous library call", [{ label: "step:commit", ageMs: 2_600 }, { label: "library:addAudioTrackWithChunks", ageMs: 2_400 }], "library_add_audio_track_with_chunks"],
    ["a module command", [{ label: "badger:badger.db.snapshot", ageMs: 3_000 }], "badger_badger_db_snapshot"],
    ["a label with digits", [{ label: "library:migrateV2", ageMs: 3_000 }], "library_migrate_v_two"],
    ["nothing tracked", [], "no_tracked_work"],
  ])("%s → %s", (_label, inflight, code) => {
    const line = scrubLogLine(
      logReportLineOf("runtime stall ended", { code: stallWorkCode({ at: "2026-12-17T16:26:54.100Z", lagMs: 2_400, inflight }), lagMs: 2_400, inflight })!,
    );
    console.info(`[runtime-host-stall-work-code] ${JSON.stringify(inflight)} -> ${line}`);
    expect(line).toBe(`runtime stall ended code=${code}`);
  });
});

/**
 * @bugfix @regression-proof BADGER-DESKTOP-45: a probe's abort fired late (`errorCode=guardian_late`: the app's own
 * loop stopped) while the runtime's loop stopped too with nothing tracked, during a playback start. Two processes
 * stopping together is the computer holding both, yet the report said `code=no_tracked_work`, blaming untracked
 * runtime code. Such a stall now reports `code=host_stall` with the streak's CPU pressure, which tells a whole-machine
 * pause (`cpu_free`) from CPU starvation (`cpu_saturated`); tracked work keeps its own code.
 */
describe("@bugfix @regression-proof a stall the app's own loop shared reports as a host stall (BADGER-DESKTOP-45)", () => {
  it.each([
    ["nothing tracked, app loop late, CPU idle", [], { guardianLate: true, cpuPressure: 0.01 }, "errorCode=guardian_late causeName=cpu_free code=host_stall"],
    ["nothing tracked, app loop late, CPU starved", [], { guardianLate: true, cpuPressure: 0.8 }, "errorCode=guardian_late causeName=cpu_saturated code=host_stall"],
    ["nothing tracked, app loop late, no PSI", [], { guardianLate: true, cpuPressure: null }, "errorCode=guardian_late code=host_stall"],
    ["nothing tracked, app loop on time", [], { guardianLate: false, cpuPressure: 0.01 }, "code=no_tracked_work"],
    ["tracked work, app loop late", [{ label: "step:commit", ageMs: 2_300 }], { guardianLate: true, cpuPressure: 0.2 }, "errorCode=guardian_late causeName=cpu_contended code=step_commit"],
  ])("%s", (_label, inflight, self, fields) => {
    const line = scrubLogLine(
      logReportLineOf("runtime stall ended", {
        code: stallWorkCode({ at: "2026-12-21T08:16:12.000Z", lagMs: 2_400, inflight }, self),
        errorCode: self.guardianLate ? "guardian_late" : undefined,
        causeName: self.guardianLate ? streakCpuWord(self.cpuPressure) : undefined,
        lagMs: 2_400,
        inflight,
      })!,
    );
    console.info(`[runtime-host-host-stall-code] ${JSON.stringify({ inflight, self })} -> ${line}`);
    expect(line).toBe(`runtime stall ended ${fields}`);
  });
});
