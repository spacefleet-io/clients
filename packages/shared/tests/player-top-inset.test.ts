import { describe, expect, it } from "vitest";
import { playerTopInset } from "../src/playerTopInset";

const tv = { frameWidth: 1920, frameHeight: 1080, inset: 24, rowHeight: 96 };

describe("[PLAY-OVL-01] the player's top row keeps its side inset from the visible picture", () => {
  it.each([
    { name: "16:9 film fills the TV", ...tv, videoWidth: 3840, videoHeight: 2160, want: 24 },
    { name: "1.85:1 film: thin black bar (21), the row starts below it", ...tv, videoWidth: 3996, videoHeight: 2160, want: 45 },
    { name: "2.39:1 film: the bar (138) holds the whole row", ...tv, videoWidth: 3840, videoHeight: 1607, want: 24 },
    { name: "4:3 film: bars at the sides only", ...tv, videoWidth: 1440, videoHeight: 1080, want: 24 },
    { name: "phone held upright", frameWidth: 412, frameHeight: 915, inset: 12, rowHeight: 48, videoWidth: 1920, videoHeight: 1080, want: 12 },
    { name: "size not known yet", ...tv, videoWidth: 0, videoHeight: 0, want: 24 },
    { name: "no reading yet", ...tv, videoWidth: undefined, videoHeight: undefined, want: 24 },
  ])("$name", ({ name, want, ...input }) => {
    const got = playerTopInset(input);
    console.info(`[player-top-inset] ${name}: ${JSON.stringify(input)} -> ${got}`);
    expect(got).toBe(want);
  });
});
