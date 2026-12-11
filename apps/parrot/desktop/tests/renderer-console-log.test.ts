/**
 * @level unit
 * REL-LOG-06: the window's warnings and errors went into `parrot-main.log` as printed, so a failed fetch's URL or a
 * player error naming a song's file sat in the file a user may send us. They now go through the same scrubber as
 * the error log before they are written.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rendererConsoleLine } from "../src/main/rendererConsole";

const SUITE = "parrot-renderer-console-log";
const mainSource = readFileSync(join(__dirname, "../src/main/index.ts"), "utf8");
/** The window's `console-message` handler, up to its closing `});`. */
const consoleMessageHandler = (): string => {
  const start = mainSource.indexOf('"console-message"');
  return mainSource.slice(start, mainSource.indexOf("\n  });", start));
};

describe(`[${SUITE}]`, () => {
  it("@req REL-LOG-06[parrot] writes a renderer warning or error without its URL, path, file name or title", () => {
    const message =
      'Failed to load "Paranoid Android" from /home/chris/Music/Radiohead/OK Computer/02 Paranoid Android.flac via https://silo1-a.spacefleet.io/storage/objects/abc123def456';
    const line = rendererConsoleLine("error", message);
    console.info(`[${SUITE}] line=${line}`);
    expect(line).toMatch(/^\[renderer:error\] /);
    for (const leak of ["Paranoid", "Radiohead", "OK Computer", "/home/chris", ".flac", "silo1-a", "abc123def456"]) {
      expect(line).not.toContain(leak);
    }
  });

  it("@req REL-LOG-06[parrot] keeps warnings and errors, and no other info or debug line", () => {
    expect(rendererConsoleLine("warning", "slow frame")).toBe("[renderer:warning] slow frame");
    expect(rendererConsoleLine("info", "hello")).toBeNull();
    expect(rendererConsoleLine("info", "[bpm] song abc: 120 BPM (confidence 0.50) in 40 ms")).toBeNull();
    expect(rendererConsoleLine("debug", "hello")).toBeNull();
    expect(rendererConsoleLine("debug", "[bpm] detector v2 → v3: 1 song(s) to measure again")).toBeNull();
  });

  it("@req PAR-FIELD-03 keeps the re-measure report whole, and only a line of exactly its shape", () => {
    const report =
      "[bpm] detector v2 → v3: 4 song(s) to measure again (1 with a tempo from the file's tags, 0 longer than 20 min measured from 10 min of their middle), 2 already measured again, 1 not read this session (tried again next launch); kept as they are: 3 typed by the user; skipped: 5 with no stored file";
    expect(rendererConsoleLine("info", report)).toBe(`[renderer:info] ${report}`);
    expect(rendererConsoleLine("info", `${report} /home/chris/Musique/song.flac`)).toBeNull();
    expect(rendererConsoleLine("info", "[bpm] detector v2 → v3: Titanic song(s) to measure again")).toBeNull();
  });

  it("@req UX-ADD-01[parrot] keeps the window drop's info lines whole, and only lines of exactly their shapes", () => {
    const kept = [
      "[window-drop] 2 importable, 0 image(s) left out, 0 refused",
      '[window-drop] file drag not taken: stands aside for <div role="dialog" data-testid="edit-dialog"> on screen; types ["Files"]',
      '[window-drop] file drag not taken: stands aside: the app asked it to stand aside; types ["text/uri-list"]',
      '[window-drop] file drag not taken: no "Files" in the drag, deciding at the drop; types []',
      '[window-drop] file drag not taken: not a file drag; types ["text/plain","text/html"]',
    ];
    for (const line of kept) expect(rendererConsoleLine("info", line)).toBe(`[renderer:info] ${line}`);
    expect(rendererConsoleLine("info", "[window-drop] 2 importable, 0 image(s) left out, 0 refused /home/chris/Musique")).toBeNull();
    expect(rendererConsoleLine("info", '[window-drop] file drag not taken: not a file drag; types ["Radiohead OK Computer"]')).toBeNull();
    expect(rendererConsoleLine("info", '[window-drop] file drag not taken: stands aside for <div data-title="Titanic"> on screen; types []')).toBeNull();
    expect(rendererConsoleLine("info", "[window-drop] drag left the window: 3 ms after it left")).toBeNull();
  });

  it("@req PAR-SUP-01 the main process records every info, warning and error line of the window in the feedback log, not only the lines parrot-main.log keeps", () => {
    const handler = consoleMessageHandler();
    const recorded = handler.indexOf('errorLog.record(level, "renderer", details.message)');
    expect(recorded).toBeGreaterThan(0);
    expect(handler.indexOf("rendererConsoleLine(details.level, details.message)")).toBeGreaterThan(recorded);
    expect(handler).not.toMatch(/if \(!line\) return/);
  });

  it("@req REL-LOG-06[parrot] the main process writes renderer lines only through the scrubbing helper", () => {
    const handler = consoleMessageHandler();
    console.info(`[${SUITE}] handler=${JSON.stringify(handler.slice(0, 200))}`);
    expect(handler).toContain("rendererConsoleLine(details.level, details.message)");
    expect(handler).not.toMatch(/log\(`\[renderer:\$\{details\.level\}\] \$\{details\.message\}`\)/);
  });
});
