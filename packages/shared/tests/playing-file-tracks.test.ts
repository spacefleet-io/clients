/**
 * @test-id SHARED-PLAYING-FILE-TRACKS-001
 * @level unit
 * @why PLAY-SUBGET-24 (Chris 2026-11-18, Black Hawk Down on the phone): the subtitle picker lists every subtitle the
 *   title already has. A subtitle file the user added beside a film (sidecar `.srt`, stored with
 *   `fileId: "external-subtitle:<candidate>"`) never equals the playing file's id, so the phone, cast, downloads, web
 *   player and Jellyfin scoping dropped it: the film looked subtitle-less and the picker went straight to the search.
 */
import { describe, expect, it } from "vitest";
import { isSidecarSubtitleFileId, sidecarSubtitleFileId, trackBelongsToPlayingFile, trackOfFileEdition } from "../src/libraryTypes";

const track = (fileId: string | null, episodeId: string | null) => ({ fileId, episodeId });
// file-1 and file-2 are two cuts of the film; file-1b is another version (quality) of file-1's cut.
const files = [
  { id: "file-1", editionId: "theatrical" },
  { id: "file-1b", editionId: "theatrical" },
  { id: "file-2", editionId: "extended" },
];

describe("the tracks of the playing file", () => {
  /** @req PLAY-SUBGET-24[badger-mobile,badger-tv] */
  it("keeps a film's sidecar subtitle, stored under its own external-subtitle id", () => {
    const sidecar = track(sidecarSubtitleFileId("cand-1"), null);
    console.info("[PLAY-SUBGET-24] sidecar", JSON.stringify(sidecar));
    expect(isSidecarSubtitleFileId(sidecar.fileId)).toBe(true);
    expect(trackBelongsToPlayingFile(sidecar, "file-1", null, files)).toBe(true);
  });

  /** @req PLAY-SUBGET-24[badger-mobile,badger-tv] */
  it("keeps the file's own tracks and unscoped ones, drops another cut's", () => {
    expect(trackBelongsToPlayingFile(track("file-1", null), "file-1", null, files)).toBe(true);
    expect(trackBelongsToPlayingFile(track(null, null), "file-1", null, files)).toBe(true);
    expect(trackBelongsToPlayingFile(track("file-2", null), "file-1", null, files)).toBe(false);
    expect(isSidecarSubtitleFileId("file-2")).toBe(false);
    expect(isSidecarSubtitleFileId(null)).toBe(false);
  });

  /** @req PLAY-SUBGET-24[badger-mobile,badger-tv] */
  it("scopes an episode's tracks, sidecars included, by the episode", () => {
    expect(trackBelongsToPlayingFile(track(sidecarSubtitleFileId("c"), "ep-1"), "file-1", "ep-1", files)).toBe(true);
    expect(trackBelongsToPlayingFile(track(sidecarSubtitleFileId("c"), "ep-2"), "file-1", "ep-1", files)).toBe(false);
  });

  /** @req PLAY-TRACK-09[badger-mobile,badger-tv] */
  it("plays a track brought by another version of the same cut, never one of another cut", () => {
    // The 2160p (file-1b) added beside the 1080p (file-1): the audio the 1080p brought plays with both.
    expect(trackBelongsToPlayingFile(track("file-1", null), "file-1b", null, files)).toBe(true);
    expect(trackBelongsToPlayingFile(track("file-1b", null), "file-1", null, files)).toBe(true);
    expect(trackBelongsToPlayingFile(track("file-2", null), "file-1b", null, files)).toBe(false);
    expect(trackOfFileEdition("file-1", "file-1b", files)).toBe(true);
    expect(trackOfFileEdition("file-2", "file-1b", files)).toBe(false);
    // Files with no edition share nothing.
    expect(trackOfFileEdition("a", "b", [{ id: "a" }, { id: "b" }])).toBe(false);
  });

  /** @req PLAY-TRACK-09[badger-mobile,badger-tv] */
  it("drops another cut's track of the same episode", () => {
    expect(trackBelongsToPlayingFile(track("file-2", "ep-1"), "file-1", "ep-1", files)).toBe(false);
    expect(trackBelongsToPlayingFile(track("file-1b", "ep-1"), "file-1", "ep-1", files)).toBe(true);
    // A track naming a file the title no longer lists stays with its episode.
    expect(trackBelongsToPlayingFile(track("gone", "ep-1"), "file-1", "ep-1", files)).toBe(true);
  });
});
