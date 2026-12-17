/**
 * PLAY-SUBGET-02: the mpv subtitle menu's "Get more subtitles…" row and the
 * search drawn over the paused video (sf-select.lua). The row shows only when
 * the app sends its label on `sf-labels-json` and asks the app to start
 * (`sf-subtitle-fetch open`). With no subtitle track the subtitles button still
 * opens the menu, Off then the row, searching nothing until the row is picked
 * (PLAY-SUBGET-05, PLAY-SUBGET-24). The app then sends panels and the
 * language list on `sf-subtitle-fetch-json`; picks and Escape come back on
 * `sf-subtitle-fetch`.
 *
 * PLAY-SUBGET-18: a fetched subtitle is replaced from the language list (the
 * app labels its row); the menu has no row of its own for it. The app then
 * sends a `confirm` view drawn over the video: Enter or a click on "Replace it"
 * sends `replace`, Escape or a click on "Keep the current one" sends `keep`.
 *
 * PLAY-SUBGET-23: "Add a subtitle file…" is the menu's last row while the app
 * sends its label; picking it sends `add-file`. PLAY-SUBGET-24: a media with no
 * catalog id gets a title field (`title` view) whose Enter sends `title <text>`.
 *
 * Runs the REAL sf-select.lua under tests/lua/mp_mock.lua. Skips loudly when no
 * Lua interpreter is on PATH (the CI image has none; run locally).
 */
import { describe, expect, it } from "vitest";
import { requireMediaBinary } from "@space/media-deps";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const TAG = "[sf-select-subtitle-fetch]";
const selectLua = fileURLToPath(new URL("../resources/osc/sf-select.lua", import.meta.url));
const driver = fileURLToPath(new URL("./lua/sf_select_fetch_scenario.lua", import.meta.url));

const LUA_CANDIDATES = ["luajit", "lua5.1", "lua5.2", "lua"];
const lua = LUA_CANDIDATES.find((bin) => spawnSync(bin, ["-v"]).status === 0) ?? null;
requireMediaBinary("a Lua interpreter (luajit, lua5.1, lua5.2 or lua)", lua !== null);
if (!lua) console.warn(`${TAG} SKIP: no Lua interpreter on PATH (tried ${LUA_CANDIDATES.join(", ")})`);

type Result = {
  items?: string[];
  menu?: string[];
  enter?: string;
  dismiss_bound?: boolean;
  prompt?: string;
  fetch?: string[][];
  fetch_on_open?: string[][];
  picks?: string[][];
  sid?: number | string;
  warned?: number;
  shown?: string;
  after?: string;
  escape?: string;
  bound?: boolean;
  default_text?: string;
  cursor?: number;
  terminated?: number;
};

// The mock's JSON encoder writes an empty Lua table as {}.
const list = <T>(value: T[] | Record<string, never> | undefined): T[] => (Array.isArray(value) ? value : []);

const runScenario = (scenario: string): Result => {
  const proc = spawnSync(lua!, [driver, selectLua, scenario], { encoding: "utf8", timeout: 30_000 });
  const resultLine = (proc.stdout ?? "").split("\n").find((line) => line.startsWith("RESULT "));
  if (proc.status !== 0 || !resultLine) {
    console.error(`${TAG} scenario=${scenario} exit=${proc.status}\n${proc.stdout ?? ""}${proc.stderr ?? ""}`);
    throw new Error(`scenario ${scenario} failed (exit ${proc.status})`);
  }
  return JSON.parse(resultLine.slice("RESULT ".length)) as Result;
};

// @req PLAY-SUBGET-02[badger-desktop]
describe.skipIf(!lua)("sf-select.lua: Get more subtitles… (PLAY-SUBGET-02)", () => {
  it("the subtitle menu ends with the row; picking it asks the app to start and changes no track", () => {
    const r = runScenario("row");
    expect(r.items).toEqual(["○ Off", "● French", "+ Get more subtitles…"]);
    expect(r.fetch).toEqual([["open"]]);
    expect(list(r.picks), "no track pick is reported").toEqual([]);
    expect(r.sid).toBe(1);
  });

  it("no row until the app sends its label, and an empty label hides it again", () => {
    expect(runScenario("row-hidden").items).toEqual(["○ Off", "● French"]);
    expect(runScenario("row-cleared").items).toEqual(["○ Off", "● French"]);
  });

  // @req PLAY-SUBGET-05[badger-desktop] @req PLAY-SUBGET-24[badger-desktop]
  it("with no subtitle track the subtitles button opens the menu, Off then Get more, and searches only when it is picked", () => {
    const r = runScenario("no-tracks");
    console.info(`${TAG} no-tracks ${JSON.stringify(r)}`);
    expect(r.items).toEqual(["● Off", "+ Weitere Untertitel suchen…"]);
    expect(list(r.fetch_on_open), "nothing searched when the menu opens").toEqual([]);
    expect(r.fetch).toEqual([["open"]]);
    expect(r.warned).toBe(0);
  });

  // Chris 2026-11-18: the subtitles button always opens the menu, even for a title that cannot be searched.
  it("with no subtitle track and nothing to search, the menu still opens with Off alone, no warning, no search", () => {
    const r = runScenario("no-tracks-no-label");
    console.info(`${TAG} no-tracks-no-label ${JSON.stringify(r)}`);
    expect(r.items).toEqual(["● Off"]);
    expect(r.warned).toBe(0);
    expect(list(r.fetch)).toEqual([]);
    expect(list(r.picks)).toEqual([["sid", "no"]]);
  });

  // @req PLAY-SUBGET-24[badger-desktop] @req PLAY-SUBGET-23[badger-desktop]
  it("with no subtitle track the menu offers Off, Get more subtitles…, then Add a subtitle file…, searching nothing", () => {
    const r = runScenario("no-tracks-both-rows");
    console.info(`${TAG} no-tracks-both-rows ${JSON.stringify(r)}`);
    expect(r.items).toEqual(["● Off", "+ Get more subtitles…", "+ Add a subtitle file…"]);
    expect(r.warned).toBe(0);
    expect(list(r.fetch_on_open)).toEqual([]);
    const fr = runScenario("no-tracks-both-rows-fr");
    expect(fr.items).toEqual(["● Désactivés", "+ Chercher d'autres sous-titres…", "+ Ajouter un fichier de sous-titres…"]);
  });

  // @req PLAY-SUBGET-23[badger-desktop]
  it("Add a subtitle file… is the last row; picking it sends add-file and changes no track", () => {
    const r = runScenario("add-file-row");
    console.info(`${TAG} add-file-row ${JSON.stringify(r)}`);
    expect(r.items).toEqual(["○ Off", "● French", "+ Get more subtitles…", "+ Add a subtitle file…"]);
    expect(r.fetch).toEqual([["add-file"]]);
    expect(list(r.picks)).toEqual([]);
    expect(r.sid).toBe(1);
  });

  // @req PLAY-SUBGET-23[badger-desktop]
  it("Add a subtitle file… shows without Get more subtitles…", () => {
    const r = runScenario("add-file-alone");
    expect(r.items).toEqual(["● Off", "+ Add a subtitle file…"]);
    expect(r.fetch).toEqual([["add-file"]]);
  });

  // @req PLAY-SUBGET-24[badger-desktop]
  it("the title view is mpv's text field prefilled with the title; Enter sends title <text> once and closes the field", () => {
    const r = runScenario("title-field");
    console.info(`${TAG} title-field ${JSON.stringify(r)}`);
    expect(r.prompt).toBe("Which film or show is this? Title:");
    expect(r.default_text).toBe("Alien");
    expect(r.cursor).toBe(6);
    expect(r.fetch).toEqual([["title", "Aliens"]]);
    expect(r.terminated).toBe(1);
  });

  // @req PLAY-SUBGET-24[badger-desktop]
  it("the title field replaces the panel; leaving it without Enter cancels", () => {
    const r = runScenario("title-cancel");
    expect(r.after).toBe("");
    expect(r.fetch).toEqual([["cancel"]]);
  });

  // @req PLAY-SUBGET-18[badger-desktop]
  it("@req PLAY-SUBGET-18 the subtitle menu has no replace row; the language list carries it and a pick sends its key", () => {
    const r = runScenario("replace-list");
    console.info(`${TAG} replace-list ${JSON.stringify(r)}`);
    expect(r.menu).toEqual(["○ Off", "● French", "+ Get more subtitles…", "+ Add a subtitle file…"]);
    expect(r.items).toEqual(["♻ French · Try another version", "English"]);
    expect(r.fetch).toEqual([["pick", "fr|plain|"]]);
  });

  // @req PLAY-SUBGET-18[badger-desktop]
  it("@req PLAY-SUBGET-18 the confirm panel draws its title and both buttons; Enter replaces and hides it", () => {
    const r = runScenario("confirm-enter");
    console.info(`${TAG} confirm-enter ${JSON.stringify(r)}`);
    expect(r.shown).toContain("Replace your French subtitle?");
    expect(r.shown).toContain("Replace it");
    expect(r.shown).toContain("Keep the current one");
    expect(r.shown).toContain("\\1c&H57B3FF&");
    expect(r.enter).toBe("ENTER");
    expect(r.escape).toBe("ESC");
    expect(r.dismiss_bound, "the panel's own Escape is replaced by the confirm's").toBe(false);
    expect(r.after).toBe("");
    expect(r.fetch).toEqual([["replace"]]);
    expect(r.bound).toBe(false);
  });

  // @req PLAY-SUBGET-18[badger-desktop]
  it("@req PLAY-SUBGET-18 Escape on the confirm keeps the current subtitle", () => {
    const r = runScenario("confirm-escape");
    expect(r.after).toBe("");
    expect(r.fetch).toEqual([["keep"]]);
    expect(r.bound).toBe(false);
  });

  // @req PLAY-SUBGET-18[badger-desktop]
  it("@req PLAY-SUBGET-18 a click on Replace it replaces; a click on Keep the current one keeps", () => {
    const replace = runScenario("confirm-click-replace");
    expect(replace.fetch).toEqual([["replace"]]);
    expect(replace.bound).toBe(false);
    const keep = runScenario("confirm-click-keep");
    expect(keep.fetch).toEqual([["keep"]]);
    expect(keep.bound).toBe(false);
  });

  // @req PLAY-SUBGET-18[badger-desktop]
  it("@req PLAY-SUBGET-18 a click outside both buttons does nothing and the confirm stays", () => {
    const r = runScenario("confirm-outside-click");
    expect(list(r.fetch)).toEqual([]);
    expect(r.bound).toBe(true);
  });

  it("the language list is mpv's menu; a pick sends its key, and closing after it is not a cancel", () => {
    const r = runScenario("list-pick");
    expect(r.prompt).toBe("Pick a language");
    expect(r.items).toEqual(["English", "Spanish"]);
    expect(r.fetch).toEqual([["pick", "es|plain|"]]);
  });

  it("leaving the list without a pick cancels (playback resumes, nothing changed)", () => {
    expect(runScenario("list-cancel").fetch).toEqual([["cancel"]]);
  });

  it("a dismissable panel is drawn centred and Escape hides it and cancels", () => {
    const r = runScenario("panel-dismiss");
    // MPV-OSC-05: the panel canvas is the OSD size in logical px (mock: 1920x1080 at hidpi 1), so its centre is (960,540).
    expect(r.shown).toContain("\\an5\\pos(960,540)");
    expect(r.shown).toContain("Looking for subtitles…");
    expect(r.escape).toBe("ESC");
    expect(r.after).toBe("");
    expect(r.fetch).toEqual([["cancel"]]);
    expect(r.bound).toBe(false);
  });

  it("a busy panel (downloading, saving) has no Escape; its text is escaped; close hides it", () => {
    const r = runScenario("panel-busy");
    expect(r.shown).toContain("Saving to your media library \\{now\\}");
    expect(r.bound).toBe(false);
    expect(r.after).toBe("");
    expect(list(r.fetch)).toEqual([]);
  });

  it("long text wraps inside the panel, which grows to fit", () => {
    const r = runScenario("panel-wrap");
    expect(r.shown).toContain("these\\Nsubtitles.");
    expect(r.shown).toContain("l 640 0 640 164 0 164");
  });
});
