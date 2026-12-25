// @bugfix @regression-proof issue #25 P6 — a premature demux EOF was taken
// as the end of the episode (ultimate run b51ea3c4, s2 c075 / x052 and 8
// resume-mismatch).
//
// Evidence (shard-2/logs/mpv-12-1791543795139.log:2954-2998):
//   14.994  mov,mp4: partial file → lavf EOF reached → "got EOF with no data"
//   15.005  "seeking to last frame..." → hr-seek to 720.000000 (paused)
//   15.016  [sf-skip] discontinuity detected: prev=145.93 cur=720.00
// The renderer poll then read time-pos 720 + eof-reached and trusted it: UI
// at the end, progress saved at 100 %, no resume offered on the next open.
//
// Fix: PrematureEofRecovery flags an EOF sample whose last trusted position
// is far from the end; the poll ignores it and seeks back to that position.
// Bounded, and a recovery that never lands still ends in a decision. A seek
// the viewer or the app made (RIGHT, Skip credits, seekbar) is trusted because
// it moved the trusted position to its target before mpv got there.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PREMATURE_EOF_MAX_RECOVERIES,
  PREMATURE_EOF_RECOVERY_WAIT_MS,
  PrematureEofRecovery,
  earlyEndDiagnostics,
} from "../src/renderer/src/lib/prematureEofRecovery";

const LOG = "[premature-eof-recovery]";
const DURATION = 720;
const NOW = 1_791_543_810_000;

const sample = (overrides: Partial<Parameters<PrematureEofRecovery["observe"]>[0]>) => ({
  eof: true,
  time: DURATION,
  duration: DURATION,
  lastTrustedTime: 145.93,
  now: NOW,
  ...overrides,
});

describe("premature EOF recovery (@bugfix @regression-proof issue #25 P6)", () => {
  it("replays s2 c075: the 145.9 → 720 EOF jump recovers at 145.9", () => {
    const recovery = new PrematureEofRecovery();
    const playing = recovery.observe(sample({ eof: false, time: 145.93, lastTrustedTime: 145.68 }));
    const jump = recovery.observe(sample({}));
    console.info(`${LOG} phase=c075 playing=${JSON.stringify(playing)} jump=${JSON.stringify(jump)}`);
    expect(playing).toEqual({ kind: "none" });
    expect(jump).toEqual({ kind: "recover", position: 145.93, attempt: 1 });
  });

  it("a genuine end (playback approached it) is trusted", () => {
    const recovery = new PrematureEofRecovery();
    const verdicts = [
      recovery.observe(sample({ eof: false, time: 719.5, lastTrustedTime: 719.25 })),
      recovery.observe(sample({ time: 719.97, lastTrustedTime: 719.5 })),
      recovery.observe(sample({ lastTrustedTime: 719.97 })),
    ];
    console.info(`${LOG} phase=natural-end verdicts=${JSON.stringify(verdicts)}`);
    expect(verdicts.every((verdict) => verdict.kind === "none")).toBe(true);
  });

  // @bugfix @regression-proof Nadège (Badger desktop, Mint 22.3, mpv 0.41.0;
  // Bugsink 730896b8, feedback 8bcccf23): B99 S4 episodes cut in the credits.
  // A stream hiccup inside the credits marker / last END_ZONE_SEC made mpv
  // jump to the end, and that jump was trusted as "the viewer skipped the
  // rest", so the tag scene was lost. Only an announced seek is trusted now.
  it("an unannounced jump to the end from the credits or the end zone recovers @req PLAY-END-01[badger-desktop]", () => {
    const recovery = new PrematureEofRecovery();
    const verdicts = {
      // 10 s before the end of a 1320 s episode, credits marker running.
      inCredits: recovery.observe(sample({ duration: 1320, time: 1320, lastTrustedTime: 1310 })),
      // 8 s before the end, no credits marker (the fallback end zone).
      inEndZone: recovery.observe(sample({ lastTrustedTime: DURATION - 8 })),
    };
    console.info(`${LOG} phase=credits-hiccup ${JSON.stringify(verdicts)}`);
    expect(verdicts.inCredits).toEqual({ kind: "recover", position: 1310, attempt: 1 });
    expect(verdicts.inEndZone).toEqual({ kind: "recover", position: DURATION - 8, attempt: 1 });
  });

  it("an announced seek to the end (RIGHT, Skip credits, seekbar) is trusted @req PLAY-END-01[badger-desktop]", () => {
    const recovery = new PrematureEofRecovery();
    // The announce (sf-osc-seek) or requestSeek moved the trusted position to
    // the target, the end, before mpv landed there.
    const verdict = recovery.observe(sample({ lastTrustedTime: DURATION }));
    const announcedNearEnd = recovery.observe(sample({ lastTrustedTime: DURATION - 1 }));
    console.info(`${LOG} phase=announced-end verdict=${JSON.stringify(verdict)} nearEnd=${JSON.stringify(announcedNearEnd)}`);
    expect(verdict).toEqual({ kind: "none" });
    expect(announcedNearEnd).toEqual({ kind: "none" });
  });

  it("missing data never triggers a recovery", () => {
    const recovery = new PrematureEofRecovery();
    const verdicts = [
      recovery.observe(sample({ eof: null, lastTrustedTime: 100 })),
      recovery.observe(sample({ duration: null, lastTrustedTime: 100 })),
      recovery.observe(sample({ lastTrustedTime: null })),
      // EOF while mpv still reports the real (mid-file) position: nothing to undo.
      recovery.observe(sample({ time: 146, lastTrustedTime: 145.9 })),
    ];
    console.info(`${LOG} phase=missing-data verdicts=${JSON.stringify(verdicts)}`);
    expect(verdicts.every((verdict) => verdict.kind === "none")).toBe(true);
  });

  it("bounds recoveries at one position, then accepts the end; a new position starts over", () => {
    const recovery = new PrematureEofRecovery();
    const atSamePosition = Array.from({ length: PREMATURE_EOF_MAX_RECOVERIES + 1 }, () =>
      recovery.observe(sample({ lastTrustedTime: 300 })),
    );
    const elsewhere = recovery.observe(sample({ lastTrustedTime: 500 }));
    console.info(`${LOG} phase=bounded same=${JSON.stringify(atSamePosition)} elsewhere=${JSON.stringify(elsewhere)}`);
    expect(atSamePosition.map((verdict) => verdict.kind)).toEqual([
      ...Array.from({ length: PREMATURE_EOF_MAX_RECOVERIES }, () => "recover"),
      "give-up",
    ]);
    expect(elsewhere).toEqual({ kind: "recover", position: 500, attempt: 1 });
  });

  it("a recovery that never shows as landed while mpv stays at EOF is reported stalled, once the wait passed", () => {
    const recovery = new PrematureEofRecovery();
    const first = recovery.observe(sample({}));
    const stalled = (now: number, overrides: { eof?: boolean | null; pendingTarget?: number | null } = {}) =>
      recovery.recoveryStalled({ eof: true, pendingTarget: 145.93, now, ...overrides });
    const checks = {
      seekInFlight: stalled(NOW + 1_000),
      otherTarget: stalled(NOW + PREMATURE_EOF_RECOVERY_WAIT_MS, { pendingTarget: 400 }),
      waitPassed: stalled(NOW + PREMATURE_EOF_RECOVERY_WAIT_MS),
    };
    // Once mpv reports a non-EOF sample, the recovery is no longer stalled.
    const landed = stalled(NOW + PREMATURE_EOF_RECOVERY_WAIT_MS + 100, { eof: false });
    const afterLanding = stalled(NOW + PREMATURE_EOF_RECOVERY_WAIT_MS * 2);
    console.info(`${LOG} phase=stall first=${JSON.stringify(first)} ${JSON.stringify({ ...checks, landed, afterLanding })}`);
    expect(first.kind).toBe("recover");
    expect(checks).toEqual({ seekInFlight: false, otherTarget: false, waitPassed: true });
    expect(landed).toBe(false);
    expect(afterLanding).toBe(false);
    // The stalled sample, observed again, is the next occurrence → bounded.
    const second = recovery.observe(sample({ now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS }));
    const third = recovery.observe(sample({ now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS * 2 }));
    expect([second.kind, third.kind]).toEqual(["recover", "give-up"]);
  });

  it("a second recovery at mpv's settled position (not the first target) still stalls and then gives up", () => {
    const recovery = new PrematureEofRecovery();
    const first = recovery.observe(sample({}));
    const firstStalled = recovery.recoveryStalled({ eof: true, pendingTarget: 145.93, now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS });
    // ensureExternalSeek rewrote lastKnownTime to mpv's settled 145.9583.
    const second = recovery.observe(sample({ lastTrustedTime: 145.9583, now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS }));
    const secondStalled = recovery.recoveryStalled({
      eof: true,
      pendingTarget: 145.9583,
      now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS * 2,
    });
    const third = recovery.observe(sample({ lastTrustedTime: 145.9583, now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS * 2 }));
    console.info(`${LOG} phase=drifted-stall ${JSON.stringify({ first, firstStalled, second, secondStalled, third })}`);
    expect([first.kind, firstStalled, second.kind, secondStalled, third.kind]).toEqual([
      "recover",
      true,
      "recover",
      true,
      "give-up",
    ]);
  });

  it("the engine poll routes every trusted sample through the premature-EOF check", () => {
    const src = readFileSync(resolve(__dirname, "../src/renderer/src/lib/useMpvPlaybackEngine.ts"), "utf8");
    const wiring = {
      observe: /prematureEof\.observe\(/.test(src),
      stallDisarms: /prematureEof\.recoveryStalled\([\s\S]{0,300}pendingStart\.arm\(null\)/.test(src),
      distrusts: /if \(recovery\) \{[\s\S]{0,40}timeTrusted = false/.test(src),
      armsTarget: /pendingStart\.arm\(recovery\.position\)/.test(src),
      seeksBack: /ensureExternalSeek\(recovery\.position\)/.test(src),
    };
    console.info(`${LOG} phase=source-wiring ${JSON.stringify(wiring)}`);
    expect(wiring).toEqual({
      observe: true,
      stallDisarms: true,
      distrusts: true,
      armsTarget: true,
      seeksBack: true,
    });
  });

  // @bugfix @regression-proof issue #25 P6 (review of PR #149): an app seek
  // (seekbar drag, keyboard, chapter) from 600 s straight to the end of a
  // 1440 s episode must stand. requestSeek used to leave lastKnownTimeRef at
  // 600, so the EOF that followed looked premature and was seeked back to 600.
  it("an app seek to the end is the trusted position, so its EOF is not undone", () => {
    const src = readFileSync(resolve(__dirname, "../src/renderer/src/lib/useMpvPlaybackEngine.ts"), "utf8");
    const start = src.indexOf("const applyRequestedSeek = (");
    const body = start >= 0 ? src.slice(start, src.indexOf("\n  };\n", start)) : "";
    const seekTrustsTarget = /lastKnownTimeRef\.current = clamped;[\s\S]{0,200}pendingStart\.userSeek\(clamped\)/.test(body);
    // Replay what the poll feeds the check after the seek: the trusted time
    // is whatever requestSeek left in lastKnownTimeRef.
    const lastTrustedTime = seekTrustsTarget ? 1440 : 600;
    const recovery = new PrematureEofRecovery();
    const verdict = recovery.observe(sample({ time: 1440, duration: 1440, lastTrustedTime }));
    console.info(`${LOG} phase=app-seek-to-end requestSeekFound=${start >= 0} seekTrustsTarget=${seekTrustsTarget} lastTrustedTime=${lastTrustedTime} verdict=${JSON.stringify(verdict)}`);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(seekTrustsTarget).toBe(true);
    expect(verdict.kind).toBe("none");
  });
});

// @req PLAY-END-01: a direct stream whose transfer failed (curl "Transferred a partial file" after its retries) leaves
// keep-open mpv at EOF on its last frame with time-pos still mid-file (observed 2026-12-08: time-pos 17.856 of 60.023,
// eof-reached true, demuxer cache eof true with no bytes ahead, and no end-file event). `observe` has nothing to undo
// there, and the player used to sit stopped with no log at all.
describe("playback that stops before the end (PLAY-END-01)", () => {
  const stuck = (overrides: Partial<Parameters<PrematureEofRecovery["stoppedBeforeEnd"]>[0]>) => ({
    eof: true,
    time: 17.856,
    duration: 60.023,
    creditsStart: null,
    now: NOW,
    ...overrides,
  });

  it("mpv held at EOF mid-file for the wait is a stop before the end: seek back there first", () => {
    const recovery = new PrematureEofRecovery();
    const checks = [
      recovery.stoppedBeforeEnd(stuck({})),
      recovery.stoppedBeforeEnd(stuck({ now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS - 1 })),
      recovery.stoppedBeforeEnd(stuck({ now: NOW + PREMATURE_EOF_RECOVERY_WAIT_MS })),
    ];
    console.info(`${LOG} phase=stopped-before-end checks=${JSON.stringify(checks)}`);
    expect(checks).toEqual([{ kind: "none" }, { kind: "none" }, { kind: "recover", position: 17.856, attempt: 1 }]);
  });

  it("a direct stream that stops again at the same place gets the same 2 recoveries, then the stop is accepted", () => {
    const recovery = new PrematureEofRecovery();
    const verdicts = [];
    let now = NOW;
    // Each round: mpv sits at EOF for the wait; after a recovery the seek lands a few tenths further and fails again.
    for (const time of [17.856, 17.9, 18.2, 18.2]) {
      recovery.stoppedBeforeEnd(stuck({ time, now }));
      now += PREMATURE_EOF_RECOVERY_WAIT_MS;
      verdicts.push(recovery.stoppedBeforeEnd(stuck({ time, now })));
      now += 1_000;
    }
    console.info(`${LOG} phase=stopped-retries verdicts=${JSON.stringify(verdicts)}`);
    expect(verdicts).toEqual([
      { kind: "recover", position: 17.856, attempt: 1 },
      { kind: "recover", position: 17.9, attempt: 2 },
      { kind: "give-up", position: 18.2, attempts: PREMATURE_EOF_MAX_RECOVERIES },
      { kind: "give-up", position: 18.2, attempts: PREMATURE_EOF_MAX_RECOVERIES },
    ]);
  });

  it("a recovered stream that played on and stops further on starts its recoveries again", () => {
    const recovery = new PrematureEofRecovery();
    const at = (time: number, now: number) => {
      recovery.stoppedBeforeEnd(stuck({ time, now }));
      return recovery.stoppedBeforeEnd(stuck({ time, now: now + PREMATURE_EOF_RECOVERY_WAIT_MS }));
    };
    at(17.856, NOW);
    at(17.856, NOW + 10_000);
    const further = at(40, NOW + 30_000);
    console.info(`${LOG} phase=stopped-further verdict=${JSON.stringify(further)}`);
    expect(further).toEqual({ kind: "recover", position: 40, attempt: 1 });
  });

  it("a brief EOF that playback leaves again, a normal end and the end zone never are", () => {
    const recovery = new PrematureEofRecovery();
    recovery.stoppedBeforeEnd(stuck({}));
    const resumed = recovery.stoppedBeforeEnd(stuck({ eof: false, time: 18.5, now: NOW + 1_000 }));
    const eofAgain = recovery.stoppedBeforeEnd(stuck({ time: 40, now: NOW + 2_000 }));
    const tooSoonAfterResume = recovery.stoppedBeforeEnd(stuck({ time: 40, now: NOW + 2_000 + PREMATURE_EOF_RECOVERY_WAIT_MS - 1 }));
    const atEnd = new PrematureEofRecovery();
    const naturalEnd = [atEnd.stoppedBeforeEnd(stuck({ time: 60 })), atEnd.stoppedBeforeEnd(stuck({ time: 60, now: NOW + 60_000 }))];
    const inZone = new PrematureEofRecovery();
    const endZone = [inZone.stoppedBeforeEnd(stuck({ time: 50 })), inZone.stoppedBeforeEnd(stuck({ time: 50, now: NOW + 60_000 }))];
    const inCredits = new PrematureEofRecovery();
    const credits = [
      inCredits.stoppedBeforeEnd(stuck({ time: 30, creditsStart: 25 })),
      inCredits.stoppedBeforeEnd(stuck({ time: 30, creditsStart: 25, now: NOW + 60_000 })),
    ];
    console.info(`${LOG} phase=not-stopped ${JSON.stringify({ resumed, eofAgain, tooSoonAfterResume, naturalEnd, endZone, credits })}`);
    for (const verdict of [resumed, eofAgain, tooSoonAfterResume, ...naturalEnd, ...endZone, ...credits]) expect(verdict).toEqual({ kind: "none" });
  });

  it("the diagnostics are bounded code fields, never a path, title or address", () => {
    const fields = earlyEndDiagnostics({
      cacheState: { eof: true, underrun: false, "fw-bytes": 0, "cache-duration": 0, "total-bytes": 1162816 },
      viaNetwork: true,
      fileFormat: "mkv",
      pausedForCache: false,
      userPaused: false,
    });
    const odd = earlyEndDiagnostics({
      cacheState: null,
      viaNetwork: null,
      fileFormat: "/home/someone/Brooklyn Nine-Nine S04E01.mkv",
      pausedForCache: null,
      userPaused: true,
    });
    console.info(`${LOG} phase=diagnostics fields=${JSON.stringify(fields)} odd=${JSON.stringify(odd)}`);
    expect(fields).toEqual({
      cacheEof: true,
      underrun: false,
      bytesAhead: false,
      cacheAhead: "0-2s",
      source: "network",
      container: "mkv",
      pausedForCache: false,
      userPaused: false,
    });
    expect(odd).toEqual({
      cacheEof: null,
      underrun: null,
      bytesAhead: null,
      cacheAhead: null,
      source: null,
      container: "other",
      pausedForCache: null,
      userPaused: true,
    });
  });

  it("the engine poll logs one early end on give-up and on a stop before the end", () => {
    const src = readFileSync(resolve(__dirname, "../src/renderer/src/lib/useMpvPlaybackEngine.ts"), "utf8");
    const wiring = {
      oncePerSession: /const earlyEnd = new EarlyEndOnce\(\)/.test(src),
      giveUp: /eofVerdict\.kind === "give-up"[\s\S]{0,700}reportEarlyEnd\("eof-jumped-to-end", eofVerdict\.position, eofVerdict\.attempts/.test(src),
      stopped: /stopVerdict\.kind === "give-up"[\s\S]{0,300}reportEarlyEnd\("eof-before-end", stopVerdict\.position, stopVerdict\.attempts/.test(src),
      stopRecovers: /const recovery = eofVerdict\.kind === "recover" \? eofVerdict : stopVerdict\.kind === "recover" \? stopVerdict : null;[\s\S]{0,900}pendingStart\.arm\(recovery\.position\)[\s\S]{0,200}ensureExternalSeek\(recovery\.position\)/.test(src),
      errors: /mpvLog\.error\(\{ \.\.\.fields, \.\.\.earlyEndDiagnostics\([\s\S]{0,400}EARLY_END_MESSAGE\)/.test(src),
      // PLAY-END-02: the jumped position is neither kept as the playhead nor saved.
      notWatched: /eofVerdict\.kind === "give-up"\) \{[\s\S]{0,200}timeTrusted = false;[\s\S]{0,2500}\} else if \(timeTrusted\) \{\s*lastKnownTimeRef\.current = time;/.test(src),
    };
    console.info(`${LOG} phase=early-end-wiring ${JSON.stringify(wiring)}`);
    expect(wiring).toEqual({ oncePerSession: true, giveUp: true, stopped: true, stopRecovers: true, errors: true, notWatched: true });
  });
});
