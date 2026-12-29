/**
 * @bugfix mpv-subtitles-cannot-be-turned-off
 * @regression-proof
 *
 * Issue #25, reported by Chris on "Orchard": the film has exactly one subtitle
 * track (French) and the app selects it by default. Once playback runs there is
 * no way to turn it off from the OSC: the subtitle menu (sf-select.lua) listed
 * only the tracks, so "off" was never a row to pick, and the track-picked
 * toggle on the selected row was invisible to the user.
 *
 * Fix: the subtitle menu (property `sid`) leads with an "Off" row, labelled
 * with the app's UI-language string (`sf-labels-json`: "Off" / "Aucun"). It is
 * the current row (● and the cursor's start row) whenever no subtitle is
 * selected. Picking it sets sid=no and reports `sf-track-picked sid no`;
 * picking a track afterwards turns it on. The aid / secondary-sid menus are
 * unchanged.
 *
 * Runs the REAL sf-select.lua under tests/lua/mp_mock.lua. Skips loudly when no
 * Lua interpreter is on PATH (the CI image has none; run locally).
 */
import { describe, expect, it } from "vitest";
import { requireMediaBinary } from "@space/media-deps";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const TAG = "[sf-select-subs-off]";
const selectLua = fileURLToPath(new URL("../resources/osc/sf-select.lua", import.meta.url));
const driver = fileURLToPath(new URL("./lua/sf_select_off_scenario.lua", import.meta.url));

const LUA_CANDIDATES = ["luajit", "lua5.1", "lua5.2", "lua"];
const lua = LUA_CANDIDATES.find((bin) => spawnSync(bin, ["-v"]).status === 0) ?? null;
requireMediaBinary("a Lua interpreter (luajit, lua5.1, lua5.2 or lua)", lua !== null);
if (!lua) {
  console.warn(`${TAG} SKIP: no Lua interpreter on PATH (tried ${LUA_CANDIDATES.join(", ")})`);
} else {
  console.info(`${TAG} using ${lua}: ${spawnSync(lua, ["-v"]).stdout.toString().trim()} sf-select.lua=${selectLua}`);
}

type Menu = { items: string[]; default_item: number; prompt: string };
type Result = {
  scenario: string;
  menuDuringLoad?: Menu;
  menuAtFileLoaded?: number;
  menus?: number;
  menusAfterSeek?: number;
  immediate?: boolean;
  menu?: Menu;
  sid?: number | string;
  aid?: number | string;
  sidSets?: number;
  aidAtPick?: number | string;
  aidBeforeSafe?: number | string;
  aidSets?: number;
  picks?: Array<[string, string]>;
  subPrompt?: string;
  audioPrompt?: string;
  osd?: unknown;
  log: string;
};

const runScenario = (scenario: string): Result => {
  const proc = spawnSync(lua!, [driver, selectLua, scenario], { encoding: "utf8", timeout: 30_000 });
  const log = `${proc.stdout ?? ""}${proc.stderr ?? ""}`;
  const resultLine = (proc.stdout ?? "").split("\n").find((line) => line.startsWith("RESULT "));
  if (proc.status !== 0 || !resultLine) {
    console.error(`${TAG} scenario=${scenario} exit=${proc.status} signal=${proc.signal}\n${log}`);
    throw new Error(`scenario ${scenario} failed (exit ${proc.status})`);
  }
  const parsed = JSON.parse(resultLine.slice("RESULT ".length)) as Omit<Result, "log">;
  console.info(`${TAG} scenario=${scenario} result=${resultLine.slice("RESULT ".length)}\n${log.split("\n").filter((l) => /input.select|track picked|sid|aid/.test(l)).join("\n")}`);
  return { ...parsed, log };
};

describe.skipIf(!lua)("sf-select.lua subtitle menu has an Off row (#25 Orchard: cannot turn subtitles off)", () => {
  it("one subtitle track, selected: Off is listed first, unselected, and picking it sets sid=no @req PLAY-TRACK-02[badger-desktop]", () => {
    const r = runScenario("single-selected");
    expect(r.menu?.items, "Off row + the one track").toEqual(["○ Off", "● French"]);
    expect(r.menu?.default_item, "cursor starts on the selected track").toBe(2);
    expect(r.sid).toBe("no");
    expect(r.picks, "the app is told, so reloads keep it off").toEqual([["sid", "no"]]);
  });

  it("subtitles off (default or after Off): the Off row is the selected row and the cursor's start row", () => {
    const r = runScenario("single-off");
    expect(r.menu?.items).toEqual(["● Off", "○ French"]);
    expect(r.menu?.default_item).toBe(1);
  });

  it("picking the track after Off turns it back on", () => {
    const r = runScenario("off-then-track");
    expect(r.sid).toBe(1);
    expect(r.picks).toEqual([["sid", "1"]]);
  });

  it("picking the track that is already on keeps it on: no toggle, and no sid re-set (mpv would refresh-seek)", () => {
    const r = runScenario("reselect-current");
    expect(r.sid).toBe(1);
    expect(r.sidSets, "sid is not re-set to its current value").toBe(0);
    expect(r.picks).toEqual([["sid", "1"]]);
  });

  it("picking Off while subtitles are already off does not re-set sid, and still reports the pick", () => {
    const r = runScenario("off-when-already-off");
    expect(r.sidSets).toBe(0);
    expect(r.picks).toEqual([["sid", "no"]]);
  });

  it("two tracks: Off sits first, the selected track is the current row; Off turns it off, a track switches", () => {
    const off = runScenario("two-tracks");
    expect(off.menu?.items).toEqual(["○ Off", "○ French", "● English"]);
    expect(off.menu?.default_item).toBe(3);
    expect(off.sid).toBe("no");
    expect(off.picks).toEqual([["sid", "no"]]);

    const sw = runScenario("two-tracks-switch");
    expect(sw.sid).toBe(1);
    expect(sw.picks).toEqual([["sid", "1"]]);
  });

  it("the Off row is labelled with the app's UI-language string (sf-labels-json), falling back to Off", () => {
    expect(runScenario("label-fr").menu?.items).toEqual(["○ Aucun", "● French"]);
    expect(runScenario("label-garbage").menu?.items, "malformed / empty labels keep the default").toEqual(["○ Off", "● French"]);
  });

  // Chris 2026-11-18 (#2988): the subtitles button always opens the menu, so a title with no subtitle track gets Off alone.
  it("no subtitle track: the menu opens with Off alone, the current row", () => {
    expect(runScenario("no-tracks").menu).toEqual({ prompt: "Select a subtitle:", items: ["● Off"], default_item: 1 });
  });

  // @bugfix badger-menu-headers-english @regression-proof
  it("the audio and subtitle menu prompts are the app's UI-language strings (sf-labels-json), English until they arrive @req PLAY-TRACK-02[badger-desktop]", () => {
    const en = runScenario("prompts-default");
    expect(en.subPrompt).toBe("Select a subtitle:");
    expect(en.audioPrompt).toBe("Select an audio track:");
    const fr = runScenario("prompts-fr");
    expect(fr.subPrompt).toBe("Choisir des sous-titres :");
    expect(fr.audioPrompt, "a later payload without the prompt (or with \"\") keeps it").toBe("Choisir une piste audio :");
    expect(JSON.stringify(fr.osd), "empty-state line").toContain("Aucune piste vidéo disponible.");
  });

  it("the audio menu is unchanged: no Off row, and picking the selected track still turns it off", () => {
    const r = runScenario("audio-keeps-toggle");
    expect(r.menu?.items).toEqual(["● English"]);
    expect(r.aid).toBe("no");
    expect(r.picks).toEqual([["aid", "no"]]);
  });
});

describe.skipIf(!lua)("sf-select.lua subtitle menu with a subtitle cut into pieces (PLAY-TRACK-07)", () => {
  it("lists the pieced subtitle once, at its first track's place, selected; picking it keeps the shown piece @req PLAY-TRACK-07[badger-desktop]", () => {
    console.info(`${TAG} PLAY-TRACK-07 phase=menu-hides-piece-tracks`);
    const r = runScenario("pieces");
    expect(r.menu?.items, "French's launch piece and the piece ahead are hidden; French keeps its row before English").toEqual([
      "○ Off",
      "● French",
      "○ English",
    ]);
    expect(r.menu?.default_item).toBe(2);
    expect(r.sid, "the shown piece stays on").toBe(3);
    expect(r.sidSets).toBe(0);
    expect(r.picks).toEqual([["sid", "3"]]);
  });

  // @bugfix osc-subtitle-listed-twice-as-piece-lands @regression-proof
  it("a piece added a moment ago is not listed as a second subtitle (#8061) @req PLAY-TRACK-07[badger-desktop]", () => {
    console.info(`${TAG} PLAY-TRACK-07 phase=menu-piece-just-added`);
    const r = runScenario("pieces-just-added");
    expect(r.menu?.items).toEqual(["○ Off", "● French", "○ English"]);
    expect(r.menu?.default_item).toBe(2);
  });

  it("subtitles off: the pieced subtitle is still listed once, at its place @req PLAY-TRACK-07[badger-desktop]", () => {
    const r = runScenario("pieces-off");
    expect(r.menu?.items).toEqual(["● Off", "○ French", "○ English"]);
    expect(r.menu?.default_item).toBe(1);
  });

  it("a new file, or a malformed list, shows every track again (track ids restart on each file)", () => {
    console.info(`${TAG} PLAY-TRACK-07 phase=menu-pieces-reset`);
    const all = ["○ Off", "○ French", "○ English", "● French", "○ French"];
    expect(runScenario("pieces-new-file").menu?.items).toEqual(all);
    expect(runScenario("pieces-garbage").menu?.items).toEqual(all);
  });
});

// @bugfix osc-track-menu-empty-during-reload @regression-proof
describe.skipIf(!lua)("sf-select.lua track menu asked for during a quality reload (#5930, macos-ultimate c002 run 65897)", () => {
  it("the audio menu opens once the reloaded file plays, with its three tracks, never 'No available audio tracks.' @req PLAY-TRACK-13[badger-desktop]", () => {
    const r = runScenario("audio-during-reload");
    expect(r.menuDuringLoad, "nothing opens while track-list is empty").toBeUndefined();
    expect(JSON.stringify(r.osd), "no empty-state line on a file with tracks").not.toContain("No available");
    expect(r.menuAtFileLoaded, "not before the file plays").toBe(0);
    expect(r.menus).toBe(1);
    expect(r.menu?.prompt).toBe("Select an audio track:");
    expect(r.menu?.items).toEqual(["○ English - Stereo", "○ French - 5.1", "● Spanish - Stereo"]);
    expect(r.menu?.default_item).toBe(3);
    expect(r.menusAfterSeek, "a seek's playback-restart opens nothing more").toBe(1);
    expect(r.immediate, "after the load the menu opens at the click").toBe(true);
  });

  // @bugfix osc-track-menu-empty-before-start-file @regression-proof
  it("a click after the old file closed but before mpv announces the new one opens the menu once it plays (#8060) @req PLAY-TRACK-13[badger-desktop]", () => {
    console.info(`${TAG} PLAY-TRACK-13 phase=click-before-start-file`);
    const r = runScenario("audio-before-start-file");
    expect(r.menuDuringLoad, "nothing opens while track-list is empty").toBeUndefined();
    expect(JSON.stringify(r.osd), "no empty-state line on a file with tracks").not.toContain("No available");
    expect(r.menuAtFileLoaded, "not before the file plays").toBe(0);
    expect(r.menus).toBe(1);
    expect(r.menu?.items).toEqual(["○ English - Stereo", "○ French - 5.1", "● Spanish - Stereo"]);
    expect(r.menusAfterSeek, "a seek's playback-restart opens nothing more").toBe(1);
  });

  it("the subtitle menu opens once the file plays, with the sidecar added on file-loaded @req PLAY-TRACK-13[badger-desktop]", () => {
    const r = runScenario("sub-during-reload");
    expect(r.menuDuringLoad, "not an Off-only menu during the load").toBeUndefined();
    expect(r.menu?.items).toEqual(["● Off", "○ French"]);
  });

  it("a load that ends with nothing playing opens the menu on what is there @req PLAY-TRACK-13[badger-desktop]", () => {
    const r = runScenario("reload-ends-idle");
    expect(r.menus).toBe(0);
    expect(JSON.stringify(r.osd)).toContain("No available audio tracks.");
  });
});

// @bugfix osc-quality-label-not-the-stored-one @regression-proof
describe.skipIf(!lua)("sf-select.lua quality menu names (wide films)", () => {
  const bySize = ["● 720p", "○ 480p", "○ 360p"];

  it("shows the quality the app stores, rungs of the same bitrate told apart by their order @req PLAY-TRACK-15[badger-desktop]", () => {
    expect(runScenario("quality-stored").menu?.items).toEqual(["● 1080p", "○ 720p", "○ 360p"]);
  });

  it("falls back to the picture size without a list, after an empty one, and for a rung the list does not name @req PLAY-TRACK-15[badger-desktop]", () => {
    expect(runScenario("quality-none").menu?.items).toEqual(bySize);
    expect(runScenario("quality-cleared").menu?.items, "the next film sent an empty list").toEqual(bySize);
    expect(runScenario("quality-garbage").menu?.items).toEqual(bySize);
    expect(runScenario("quality-other-film").menu?.items).toEqual(["● 1080p"]);
  });
});

// @bugfix early-audio-pick-loses-sound @regression-proof
describe.skipIf(!lua)("sf-select.lua audio pick in a film's first second (#8001)", () => {
  it("waits for 1.25 s of playback, then switches once; the app and the menu know at once @req PLAY-TRACK-14[badger-desktop]", () => {
    const r = runScenario("early-pick");
    expect(r.aidAtPick, "an early switch makes mpv seek before the start of the film").toBe(1);
    expect(r.menu?.items).toEqual(["○ English", "● French"]);
    expect(r.menu?.default_item).toBe(2);
    expect(r.aidBeforeSafe).toBe(1);
    expect(r.aid).toBe(2);
    expect(r.aidSets).toBe(1);
    expect(r.picks).toEqual([["aid", "2"]]);
  });

  it("going back to the playing track before then switches nothing @req PLAY-TRACK-14[badger-desktop]", () => {
    const r = runScenario("early-back");
    expect(r.aid).toBe(1);
    expect(r.aidSets).toBe(0);
    expect(r.picks).toEqual([["aid", "2"], ["aid", "1"]]);
  });

  it("turning the waiting track off turns the sound off at once, for good @req PLAY-TRACK-14[badger-desktop]", () => {
    const r = runScenario("early-off");
    expect(r.aidBeforeSafe).toBe("no");
    expect(r.aid).toBe("no");
  });

  it("a new file drops the waiting pick: its track id belongs to the previous one @req PLAY-TRACK-14[badger-desktop]", () => {
    expect(runScenario("early-reload").aidSets).toBe(0);
  });

  it("a local file switches at once @req PLAY-TRACK-14[badger-desktop]", () => {
    expect(runScenario("early-local-file").aidAtPick).toBe(2);
  });
});
