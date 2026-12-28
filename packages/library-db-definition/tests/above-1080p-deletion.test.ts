/**
 * @req ACCT-PLAN-13[badger-desktop]
 * @req ACCT-PLAN-13[badger-mobile]
 *
 * What a title loses when the videos above 1080p go. A piece listed wrongly breaks a video the user may keep, and it
 * cannot be brought back.
 */
import { expect, it } from "vitest";
import { planAbove1080pDeletion } from "../src/above1080pDeletion";

type Details = Parameters<typeof planAbove1080pDeletion>[0];

const file = (id: string, extra: object = {}) => ({ id, season: null, episode: null, editionId: null, ...extra });
const version = (id: string, fileId: string, quality: string, extra: object = {}) => ({
  id,
  fileId,
  quality,
  initKey: `${id}-init`,
  chunks: [{ key: `${id}-1`, sizeBytes: 1 }],
  ...extra,
});
const audio = (id: string, fileId: string | null, episodeId: string | null = null) => ({
  id,
  fileId,
  episodeId,
  initKey: `${id}-init`,
  chunks: [{ key: `${id}-1`, sizeBytes: 1 }],
});
const subtitle = (id: string, fileId: string | null, episodeId: string | null = null) => ({ id, fileId, episodeId, objectKey: `${id}-text` });
const plan = (details: object) => {
  const result = planAbove1080pDeletion({ files: [], episodes: [], formats: [], audioTracks: [], subtitleTracks: [], ...details } as unknown as Details);
  console.info("[above-1080p-deletion]", JSON.stringify(result));
  return result;
};

it("leaves a title with nothing above 1080p alone, an unknown quality included", () => {
  expect(plan({ files: [file("f")], formats: [version("a", "f", "1080p"), version("b", "f", "")] })).toEqual({ kind: "none" });
});

it("keeps the 1080p version of the same file with every track, and a piece both versions use", () => {
  const result = plan({
    files: [file("f")],
    formats: [version("uhd", "f", "4K", { chunks: [{ key: "uhd-1" }, { key: "both" }] }), version("hd", "f", "1080p", { chunks: [{ key: "hd-1" }, { key: "both" }] })],
    audioTracks: [audio("fr", "f")],
    subtitleTracks: [subtitle("en", "f")],
  });
  expect(result).toEqual({ kind: "delete", formatIds: ["uhd"], emptiedFiles: [], audioTrackIds: [], subtitleTrackIds: [], heirs: [], keys: ["uhd-init", "uhd-1"] });
});

it("takes every track of a film left with no file, the ones that name no file included", () => {
  const result = plan({
    files: [file("f")],
    formats: [version("uhd", "f", "2160p")],
    audioTracks: [audio("fr", "f"), audio("de", null)],
    subtitleTracks: [subtitle("en", null)],
  });
  expect(result).toMatchObject({ emptiedFiles: ["f"], audioTrackIds: ["fr", "de"], subtitleTrackIds: ["en"], heirs: [] });
  expect(result.kind === "delete" && result.keys.sort()).toEqual(["de-1", "de-init", "en-text", "fr-1", "fr-init", "uhd-1", "uhd-init"]);
});

it("passes the tracks to another file of the same edition, and drops only its own beside another edition", () => {
  const formats = [version("uhd", "big", "4K"), version("hd", "small", "1080p")];
  const audioTracks = [audio("own", "big"), audio("other", "small"), audio("loose", null)];
  expect(plan({ files: [file("big"), file("small")], formats, audioTracks })).toMatchObject({
    audioTrackIds: [],
    heirs: [{ fileId: "big", heirFileId: "small" }],
    keys: ["uhd-init", "uhd-1"],
  });
  expect(plan({ files: [file("big", { editionId: "directors" }), file("small")], formats, audioTracks })).toMatchObject({
    audioTrackIds: ["own"],
    heirs: [],
  });
});

it("touches only the episode that loses its file", () => {
  const result = plan({
    files: [file("f1", { season: 1, episode: 1 }), file("f2", { season: 1, episode: 2 })],
    episodes: [
      { id: "e1", seasonNumber: 1, episodeNumber: 1 },
      { id: "e2", seasonNumber: 1, episodeNumber: 2 },
    ],
    formats: [version("uhd", "f1", "4K"), version("hd", "f2", "1080p")],
    audioTracks: [audio("a1", "f1", "e1"), audio("a2", "f2", "e2")],
    subtitleTracks: [subtitle("s1", null, "e1"), subtitle("s2", null, "e2")],
  });
  expect(result).toMatchObject({ emptiedFiles: ["f1"], audioTrackIds: ["a1"], subtitleTrackIds: ["s1"] });
});

it("refuses a title whose piece list did not read, even when the unread track would stay", () => {
  const files = [file("f")];
  const uhd = version("uhd", "f", "4K");
  expect(plan({ files, formats: [{ ...uhd, chunks: [] }] })).toEqual({ kind: "unreadable", trackId: "uhd" });
  expect(plan({ files, formats: [uhd], audioTracks: [{ ...audio("fr", "f"), chunks: undefined }] })).toEqual({ kind: "unreadable", trackId: "fr" });
});
