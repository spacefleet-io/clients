/** @req INGS-QUAL-06[badger-desktop] */
import { describe, expect, it } from "vitest";
import {
  above1080pResolution,
  missing1080pVersions,
  splitAbove1080p,
  versions1080pSeconds,
} from "../src/renderer/src/components/fileIngestionAbove1080p";
import type { Version1080p } from "../src/renderer/src/components/fileIngestionAbove1080p";
import type { EditionFileHint } from "../src/renderer/src/components/fileIngestionEditionPlan";

const file = (id: string, width: number, height: number) => ({ id, probe: { video: { width, height } } });
const uhd = file("uhd", 3840, 2160);
const qhd = file("qhd", 2560, 1440);
const hd = file("hd", 1920, 1080);
const pick = (candidate: { id: string }, quality: string) => ({ candidate, quality });
const split = (over: Partial<Parameters<typeof splitAbove1080p>[0]>) =>
  splitAbove1080p({ candidates: [], selected: [], skipped: new Set(), targetQualities: [], ...over });

describe("which files go up as a 1080p version", () => {
  it("one 4K file is capped", () => {
    expect(split({ candidates: [uhd], selected: [pick(uhd, "2160p")] })).toEqual({ capped: ["uhd"], leftOut: [] });
  });

  it("nothing when no file is above 1080p", () => {
    expect(split({ candidates: [hd], selected: [pick(hd, "1080p")] })).toEqual({ capped: [], leftOut: [] });
  });

  it("the 4K file is left out beside a 1080p one, in either order", () => {
    for (const selected of [[pick(uhd, "2160p"), pick(hd, "1080p")], [pick(hd, "1080p"), pick(uhd, "2160p")]]) {
      expect(split({ candidates: [uhd, hd], selected })).toEqual({ capped: [], leftOut: ["uhd"] });
    }
  });

  it("4K and 2K of one edition give one 1080p version", () => {
    expect(split({ candidates: [uhd, qhd], selected: [pick(uhd, "2160p"), pick(qhd, "1440p")] })).toEqual({
      capped: ["uhd"],
      leftOut: ["qhd"],
    });
  });

  it("two editions give one version each", () => {
    const hints = new Map<string, EditionFileHint>([
      ["uhd", { editionId: "a", newEdition: { name: "Theatrical", durationSeconds: null } }],
      ["qhd", { editionId: "b", newEdition: { name: "Extended", durationSeconds: null } }],
    ]);
    expect(split({ candidates: [uhd, qhd], selected: [pick(uhd, "2160p"), pick(qhd, "1440p")], hints })).toEqual({
      capped: ["uhd", "qhd"],
      leftOut: [],
    });
  });

  it("nothing is made when the edition it joins already stores 1080p", () => {
    const hints = new Map<string, EditionFileHint>([["uhd", { editionId: "a" }]]);
    expect(split({ candidates: [uhd], selected: [pick(uhd, "2160p")], hints, targetQualities: ["1080p"] })).toEqual({
      capped: [],
      leftOut: ["uhd"],
    });
  });

  it("a file above 1080p that was not picked never goes up, one the user skipped is not mentioned", () => {
    expect(split({ candidates: [uhd, qhd], selected: [pick(uhd, "2160p")], skipped: new Set() }).leftOut).toEqual(["qhd"]);
    expect(split({ candidates: [uhd], selected: [], skipped: new Set(["uhd"]) })).toEqual({ capped: [], leftOut: [] });
  });
});

describe("which files get a 1080p version beside them, on a plan that takes them", () => {
  const missing = (over: Partial<Parameters<typeof missing1080pVersions>[0]>) =>
    missing1080pVersions({ candidates: [], selected: [], skipped: new Set(), targetQualities: [], ...over });

  it("one per edition, and none when it has or gets 1080p", () => {
    expect(missing({ candidates: [uhd, qhd], selected: [pick(uhd, "2160p"), pick(qhd, "1440p")] })).toEqual(["uhd"]);
    expect(missing({ candidates: [uhd, hd], selected: [pick(uhd, "2160p"), pick(hd, "1080p")] })).toEqual([]);
    expect(missing({ candidates: [uhd], selected: [pick(uhd, "2160p")], targetQualities: ["1080p"], hints: new Map([["uhd", { editionId: "a" }]]) })).toEqual([]);
  });

  it("none for a file whose own quality is already named 1080p", () => {
    const wide = file("wide", 2048, 858);
    expect(missing({ candidates: [wide], selected: [pick(wide, "1080p")] })).toEqual([]);
  });
});

describe("what the window says", () => {
  it("names the resolution", () => {
    expect(above1080pResolution([uhd])).toBe("4K");
    expect(above1080pResolution([file("dci", 3840, 1600)])).toBe("4K");
    expect(above1080pResolution([qhd])).toBe("2K");
    expect(above1080pResolution([uhd, qhd])).toBe("2K/4K");
  });

  it("gives the time once every version is measured", () => {
    const ready: Version1080p = { status: "ready", durationSeconds: 3000, sizeBytes: 1, videoSpeeds: [2, 1], audioSpeed: null };
    expect(versions1080pSeconds([])).toBeNull();
    expect(versions1080pSeconds([{ ...uhd, version1080p: ready }])).toBe(1500);
    // Two at once run at 1x each: side by side, not one after the other.
    expect(versions1080pSeconds([{ ...uhd, version1080p: ready }, { ...qhd, version1080p: ready }])).toBe(3000);
    expect(versions1080pSeconds([{ ...uhd, version1080p: ready }, { ...qhd, version1080p: { status: "estimating" } }])).toBeNull();
    expect(versions1080pSeconds([{ ...uhd, version1080p: { status: "failed" } }])).toBeNull();
  });
});
