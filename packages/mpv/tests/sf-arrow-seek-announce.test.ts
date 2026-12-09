/**
 * @req PLAY-END-01[badger-desktop]
 *
 * The LEFT / RIGHT keys seek inside mpv, where the app cannot see them: mpv
 * reports the pre-seek time-pos until the seek lands. Pressing RIGHT into the
 * end then reached EOF with the app's last position well before the end,
 * which looked like a segment fetch that failed (a premature EOF), so the
 * player sought back and logged "playback ended early". Like the OSC seekbar,
 * sf.lua now announces each key seek's target on `sf-osc-seek`.
 *
 * Runs the REAL sf.lua under tests/lua/mp_mock.lua (no mpv).
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { requireMediaBinary } from "@space/media-deps";

const TAG = "[sf-arrow-seek]";
const sfLua = fileURLToPath(new URL("../resources/osc/sf.lua", import.meta.url));
const driver = fileURLToPath(new URL("./lua/sf_arrow_seek_scenario.lua", import.meta.url));
const LUA_CANDIDATES = ["luajit", "lua5.1", "lua5.2", "lua"];
const lua = LUA_CANDIDATES.find((bin) => spawnSync(bin, ["-v"]).status === 0) ?? null;
requireMediaBinary("a Lua interpreter (luajit, lua5.1, lua5.2 or lua)", lua !== null);
if (!lua) console.warn(`${TAG} SKIP: no Lua interpreter on PATH (tried ${LUA_CANDIDATES.join(", ")})`);

const runScenario = (scenario: string): Record<string, unknown> => {
  const proc = spawnSync(lua!, [driver, sfLua, scenario], { encoding: "utf8", timeout: 30_000 });
  const log = `${proc.stdout ?? ""}${proc.stderr ?? ""}`;
  const resultLine = (proc.stdout ?? "").split("\n").find((line) => line.startsWith("RESULT "));
  console.info(`${TAG} scenario=${scenario} exit=${proc.status}\n${log.split("\n").filter((l) => /arrow-seek|seek|RESULT|rror/.test(l)).join("\n")}`);
  if (proc.status !== 0 || !resultLine) {
    console.error(`${TAG} scenario=${scenario} full output:\n${log}`);
    throw new Error(`scenario ${scenario} failed (exit ${proc.status})`);
  }
  return JSON.parse(resultLine.slice("RESULT ".length)) as Record<string, unknown>;
};

describe.skipIf(!lua)("sf.lua arrow-key seeks announce their target (PLAY-END-01)", () => {
  it("RIGHT presses before mpv lands chain from the last target and stop at the end; LEFT after it landed starts from time-pos", () => {
    const r = runScenario("chained");
    expect(r.forward, "1175 → 1185 → 1195 → end (1200), not 1185 three times").toEqual(["1185.000", "1195.000", "1200.000"]);
    expect(r.all, "after playback-restart LEFT steps from time-pos 5, never below 0").toEqual(["1185.000", "1195.000", "1200.000", "0.000"]);
    expect(r.relative, "mpv still does the seek itself").toEqual([10, 10, 10, -10]);
  });
});
