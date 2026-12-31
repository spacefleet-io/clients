/**
 * @test-id SHARED-PICTURE-FIT-001
 * @level unit
 * @req DODO-LIB-05[dodo]
 * @why Filling the frame cut letters of the title off 4 in 10 covers of a real library. The computer, the phone and the
 *   tablet must decide alike which covers are shown whole.
 */
import { describe, expect, it } from "vitest";
import { showsWhole } from "../src/pictureFit";

describe("showsWhole (DODO-LIB-05)", () => {
  const frame = { width: 200, height: 300 };

  it("fills the frame up to a cut of a twentieth, on either side", () => {
    const cuts = [[2000, 3000], [2100, 3000], [2110, 3000], [2000, 3150], [2000, 3170]].map(([width, height]) => showsWhole({ width: width!, height: height! }, frame));
    expect(cuts).toEqual([false, false, true, false, true]);
  });

  it("fills the frame while a size is not known", () => {
    expect(showsWhole({ width: 0, height: 0 }, frame)).toBe(false);
    expect(showsWhole({ width: 1000, height: 1000 }, { width: 0, height: 0 })).toBe(false);
  });
});
