/**
 * @bugfix @regression-proof PLAY-SUBORDER-01
 *
 * windows-ultimate 66224 c038: the user picked French (sid 2 of English, French, French forced); an ABR reload
 * followed and the subtitle effect read mpv's track-list mid-reload (empty), so it `sub-add`ed French itself before
 * sf.lua re-added its cached list. mpv numbered French 1 and the menu became French, English, French forced. The pick
 * now waits for sf.lua's list and selects French by its sid.
 *
 * windows-ultimate 67566 c038: the user picked French (forced), the last of the list; an ABR reload followed and the
 * effect read a track-list where sf.lua's English and French had landed but its forced add was still loading. It
 * took that partial list for "sf.lua is done" and `sub-add`ed French (forced) too: the menu showed it twice. A pick
 * is now only the renderer's once a sidecar sf.lua lists after it is in mpv.
 */
import type { MpvTrack } from "@space/mpv-protocol";
import { describe, expect, it } from "vitest";
import { planSubtitlePick, resolveSubtitlePick } from "../src/subtitlePick";

const ENG = "C:\\cache\\eng.srt";
const FRA = "C:\\cache\\fra.srt";
const FRF = "C:\\cache\\fra-forced.srt";
const LUA_LIST: ReadonlySet<string> = new Set([ENG, FRA, FRF]);
const FRENCH = { url: FRA, expectedLang: "fr", expectedTitle: "French - SRT" };

const sub = (id: number, url: string, lang: string, title: string): MpvTrack => ({
  id,
  type: "sub",
  external: true,
  "external-filename": url,
  lang,
  title,
});
const VIDEO: MpvTrack = { id: 1, type: "video" };
const SF_LUA_LIST: MpvTrack[] = [
  VIDEO,
  sub(1, ENG, "en", "English - SRT"),
  sub(2, FRA, "fr", "French - SRT"),
  sub(3, FRF, "fr", "French (forced) SRT"),
];

describe("@req PLAY-SUBORDER-01[badger-desktop] subtitle pick against sf.lua's list", () => {
  it("mid-reload (no sidecar in mpv yet): waits for sf.lua, never sub-adds the pick ahead of its list", async () => {
    const reads: MpvTrack[][] = [[], [VIDEO], SF_LUA_LIST];
    let sleeps = 0;
    const plan = await resolveSubtitlePick({
      readTracks: async () => reads.shift() ?? SF_LUA_LIST,
      query: FRENCH,
      luaUrls: () => LUA_LIST,
      cancelled: () => false,
      sleep: async () => {
        sleeps += 1;
      },
    });
    expect(plan).toEqual({ kind: "select", sid: 2 });
    expect(sleeps).toBe(2);
  });

  it("a sidecar sf.lua does not own is added by the renderer", () => {
    expect(planSubtitlePick([VIDEO], FRENCH, new Set([ENG]))).toEqual({ kind: "add" });
  });

  it("a pick whose load failed after sf.lua got past it is added by the renderer", () => {
    expect(planSubtitlePick([VIDEO, sub(1, ENG, "en", "English - SRT"), sub(2, FRF, "fr", "French (forced) SRT")], FRENCH, LUA_LIST)).toEqual({ kind: "add" });
  });

  it("gives the pick to the renderer when sf.lua's list never lands within the budget", async () => {
    let clock = 0;
    const plan = await resolveSubtitlePick({
      readTracks: async () => [VIDEO],
      query: FRENCH,
      luaUrls: () => LUA_LIST,
      cancelled: () => false,
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
    });
    expect(plan).toEqual({ kind: "add" });
    expect(clock).toBe(10_000);
  });

  it("stops (null) when a newer apply cancels this one", async () => {
    const plan = await resolveSubtitlePick({
      readTracks: async () => [],
      query: FRENCH,
      luaUrls: () => LUA_LIST,
      cancelled: () => true,
      sleep: async () => {},
    });
    expect(plan).toBeNull();
  });
});

describe("@req PLAY-SUBORDER-02[badger-desktop] subtitle pick while sf.lua's list is partly loaded", () => {
  it("67566 c038: sf.lua's list is partly in mpv (the pick still loading): waits, then selects, never adds it twice", async () => {
    const FORCED = { url: FRF, expectedLang: "fr", expectedTitle: "French (forced) SRT" };
    const partial = [VIDEO, sub(1, ENG, "en", "English - SRT"), sub(2, FRA, "fr", "French - SRT")];
    expect(planSubtitlePick(partial, FORCED, LUA_LIST)).toEqual({ kind: "await-lua" });
    const reads: MpvTrack[][] = [[VIDEO, sub(1, ENG, "en", "English - SRT")], partial, SF_LUA_LIST];
    let sleeps = 0;
    const plan = await resolveSubtitlePick({
      readTracks: async () => reads.shift() ?? SF_LUA_LIST,
      query: FORCED,
      luaUrls: () => LUA_LIST,
      cancelled: () => false,
      sleep: async () => {
        sleeps += 1;
      },
    });
    expect(plan).toEqual({ kind: "select", sid: 3 });
    expect(sleeps).toBe(2);
  });
});

