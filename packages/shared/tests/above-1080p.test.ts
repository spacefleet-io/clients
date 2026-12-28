/** @req INGS-QUAL-06 */
import { describe, expect, it } from "vitest";
import { heightFitting1080p, isPictureAbove1080p } from "../src/above1080p";
import { planTakesAbove1080p } from "../src/storagePlans";

describe("which pictures are above 1080p", () => {
  it.each([
    [1920, 1080, false],
    [1080, 1920, false],
    [2048, 1080, false],
    [2560, 1070, true],
    [2560, 1440, true],
    [3840, 1600, true],
    [2160, 3840, true],
    [null, undefined, false],
  ])("%s x %s: %s", (width, height, above) => {
    expect(isPictureAbove1080p(width, height)).toBe(above);
  });
});

describe("which plans take videos above 1080p", () => {
  it.each([
    ["free", false],
    ["mini", false],
    ["tier1", false],
    ["tier2", true],
    ["tier3", true],
    ["unlimited", true],
  ])("%s: %s", (plan, takes) => {
    expect(planTakesAbove1080p(plan)).toBe(takes);
  });
});

describe("the height of the 1080p version", () => {
  it.each([
    [3840, 2160, 1080],
    [3840, 1600, 800],
    [2560, 1070, 802],
    [2160, 3840, 1920],
    // A squarer picture is held by its height.
    [2880, 2160, 1080],
    // Never enlarged.
    [1280, 720, 720],
    [0, 0, 1080],
  ])("%s x %s gives %s", (width, height, expected) => {
    expect(heightFitting1080p(width, height)).toBe(expected);
  });
});
