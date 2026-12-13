// @req PLAY-ABR-06[badger-desktop] @bugfix @regression-proof
//
// windows-ultimate run 66509 (seed 1796147813281) case c025: the harness quit mpv at
// 1796322801346; the ABR tick had sampled just before and logged `abr decode-fallback` at 801478, so the
// init effect reloaded (phase `reloading`) at 801559. At the branch mpv was gone (processActive false) and
// loadStream fell through to a fresh launch (801809). Main dropped launch 1's exit as stale, the playback
// never closed, the new mpv hid the app window and stayed behind as `orphan-mpv`.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { initialPhase, reducePhase } from "@space/desktop-mpv-playback";
import { describe, expect, it } from "vitest";
import { decideLoadBranch } from "../src/renderer/src/lib/formatSwitchReload";

const engineSource = readFileSync(
  resolve(process.cwd(), "src/renderer/src/lib/useMpvPlaybackEngine.ts"),
  "utf8",
);

describe("@req PLAY-ABR-06[badger-desktop] a quality switch never reopens a closed player", () => {
  it("66509 c025 replay: a reload of the playing player whose mpv is gone abandons", () => {
    expect(decideLoadBranch({ reloadOfPlayingPlayer: true, mpvAlive: false })).toBe("abandon");
  });

  it("a fresh play over a stale lifecycle still launches", () => {
    expect(decideLoadBranch({ reloadOfPlayingPlayer: false, mpvAlive: false })).toBe("launch");
  });

  it("a live mpv always gets loadfile", () => {
    expect(decideLoadBranch({ reloadOfPlayingPlayer: true, mpvAlive: true })).toBe("loadfile");
    expect(decideLoadBranch({ reloadOfPlayingPlayer: false, mpvAlive: true })).toBe("loadfile");
  });

  it("a load started while playing is a reload; one started from idle is not", () => {
    const launching = reducePhase(initialPhase, { type: "start_load", intent: "auto" });
    expect(launching.kind).toBe("launching");
    const playing = { ...launching, kind: "playing" as const, gen: 1 };
    expect(reducePhase(playing, { type: "start_load", intent: "auto" }).kind).toBe("reloading");
  });

  it("loadStream reads the reload flag before its first await and abandons before the launch branch", () => {
    const body = engineSource.slice(engineSource.indexOf("const loadStream = useCallback"));
    const flag = body.search(/const reloadOfPlayingPlayer = phaseRef\.current\.kind === "reloading";/);
    const firstAwait = body.search(/\bawait [\w(]/);
    expect(flag).toBeGreaterThan(-1);
    expect(flag).toBeLessThan(firstAwait);
    const branch = body.search(/decideLoadBranch\(\{ reloadOfPlayingPlayer, mpvAlive: processActive \}\)/);
    const abandon = body.search(/if \(branch === "abandon"\) \{[\s\S]{0,800}?throw new Error\(PLAYBACK_LOAD_STOPPED\);/);
    const launch = body.search(/if \(!processActive\) \{/);
    expect(branch).toBeGreaterThan(flag);
    expect(abandon).toBeGreaterThan(branch);
    expect(abandon).toBeLessThan(launch);
  });
});
