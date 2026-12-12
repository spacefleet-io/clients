/**
 * UX-SUP-05 / REL-LOG-06: the log every app attaches to feedback (always, UX-SUP-02) keeps the newest info, warning
 * and error lines and scrubs each line as it is recorded, so nothing personal ever sits in it.
 */
import { describe, expect, it } from "vitest";
import { createErrorLog, ERROR_LOG_LINES } from "../src/errorLog";

const P = "[error-log]";
const fixedNow = () => new Date("2026-11-07T10:00:00.000Z");

describe("@req UX-SUP-05[badger-mobile,parrot] the shared error log is cleaned as it is recorded", () => {
  it("formats one timestamped line per record, oldest first", () => {
    const log = createErrorLog({ now: fixedNow });
    log.record("warn", "player", "buffer underrun");
    log.record("error", "sync", "upload failed");
    const text = log.read();
    console.info(`${P} phase=format log=\n${text}`);
    expect(text).toBe(
      "2026-11-07T10:00:00.000Z [WARN] [player] buffer underrun\n2026-11-07T10:00:00.000Z [ERROR] [sync] upload failed",
    );
  });

  it("drops addresses, home paths and emails before they reach the log", () => {
    const log = createErrorLog({ now: fixedNow });
    log.record("error", "api", "GET https://api.spacefleet.io/v1/media?token=abc failed for chris@example.com");
    log.record("error", "fs", "could not open /home/chris/Videos/Holiday 2025.mkv");
    log.record("warn", "net", "peer 192.168.0.20 refused");
    const text = log.read();
    console.info(`${P} phase=scrub log=\n${text}`);
    expect(text).not.toContain("token=abc");
    expect(text).not.toContain("chris@example.com");
    expect(text).not.toContain("/home/chris");
    expect(text).not.toContain("Holiday 2025");
    expect(text).not.toContain("192.168.0.20");
    expect(text.split("\n")).toHaveLength(3);
  });

  it("keeps only the newest lines", () => {
    const log = createErrorLog({ maxLines: 3, now: fixedNow });
    for (let i = 1; i <= 5; i += 1) log.record("error", "loop", `failure ${i}`);
    const lines = log.read().split("\n");
    console.info(`${P} phase=cap kept=${lines.length} default=${ERROR_LOG_LINES}`);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("failure 3");
    expect(lines[2]).toContain("failure 5");
    expect(ERROR_LOG_LINES).toBe(500);
  });

  it("an empty log reads as an empty string", () => {
    expect(createErrorLog().read()).toBe("");
  });
});

/**
 * @bugfix @regression-proof feedback-log-payloads-lost (Nadège's feedback 2026-12-11, feedback 8bcccf23): her log cut
 * `[track-prefs] play-start selection … audioDefault=<id> audioSo...` at 300 characters, losing the decision fields,
 * and one path-shaped field wiped every field after it.
 */
describe("@req UX-SUP-05[badger-desktop,badger-mobile,parrot] a feedback log line keeps its fields", () => {
  const selection =
    "[track-prefs] play-start selection mediaId=3f2c9a1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b episodeId=9a8b7c6d-1e2f-4a3b-8c9d-0e1f2a3b4c5d prefs.audioLanguage=en prefs.subtitle.language=fr prefs.subtitle.format=srt prefs.updatedAt=2026-12-01T10:00:00.000Z defaultAudioLanguage=en originalLanguage=en defaultSubtitleLanguage=fr subtitleSetAt=null audioDefault=5e4d3c2b-1a0f-4e9d-8c7b-6a5f4e3d2c1b audioSource=prefs subDefault=null subtitlesOffRemembered=false";

  it("@bugfix @regression-proof keeps a long structured line whole (no 300-character cut)", () => {
    const log = createErrorLog({ now: fixedNow });
    log.record("info", "renderer", selection);
    const text = log.read();
    console.info(`${P} phase=long-line length=${selection.length} log=\n${text}`);
    expect(selection.length).toBeGreaterThan(300);
    expect(text).toContain("audioSource=prefs subDefault=null subtitlesOffRemembered=false");
    expect(text).not.toContain("...");
    expect(text).not.toContain("3f2c9a1e");
  });

  it("@bugfix @regression-proof a path field goes alone, the fields after it stay", () => {
    const log = createErrorLog({ now: fixedNow });
    log.record("warn", "player", "load failed file=/home/alice/Videos/Secret Film (2024).mkv status=404 audioSource=prefs");
    log.record("warn", "player", "load failed dir=Movies/Secret Film code=E_LOAD");
    const text = log.read();
    console.info(`${P} phase=path-field log=\n${text}`);
    expect(text).not.toContain("Secret");
    expect(text).not.toContain("alice");
    expect(text).toContain("status=404 audioSource=prefs");
    expect(text).toContain("code=E_LOAD");
  });
});
