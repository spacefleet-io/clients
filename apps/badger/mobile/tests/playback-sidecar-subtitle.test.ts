/**
 * @test-id MOBILE-PLAYBACK-SIDECAR-SUBTITLE-001
 * @level unit
 * @bugfix
 * @regression-proof
 *
 * Why this exists: the quality-switch fallback reloads the file with `loadfile replace`, which
 * drops every sidecar subtitle added with `sub-add`. The reload restored `sid=N` but the track no
 * longer existed, so subtitles vanished while the controls still showed them selected (picking the
 * same one again was a no-op). The switch must re-add the active sidecar after the reload (the follower
 * remembers which one, `subtitlePieceFollower.test.ts`); this helper decides where to fetch it from.
 */
import { describe, expect, it } from "vitest";
import type { SubtitleTrack } from "@space/mobile-mpv-playback";
import { sidecarSubtitleUrl } from "../src/lib/playback/sidecarSubtitle";

const TAG = "[playback-sidecar-subtitle]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const sub = (id: string, language: string, label: string): SubtitleTrack => ({
  id,
  language,
  label,
  isDefault: false,
  format: "vtt",
  url: `subs/${id}.vtt`,
}) as SubtitleTrack;

describe("sidecar subtitle url", () => {
  it("@bugfix @regression-proof is the local proxy's object url for the subtitle key", () => {
    expect(sidecarSubtitleUrl("http://127.0.0.1:4455/playback/master.m3u8", sub("s1", "en", "English"), false, "start")).toBe(
      "http://127.0.0.1:4455/playback/object/subs%2Fs1.vtt",
    );
  });

  const pgs: SubtitleTrack = {
    id: "pgs-fr",
    language: "fr",
    label: "Français",
    isDefault: false,
    format: "pgs",
    encrypted: false,
    url: "subs-fr-pgs/fre.sup",
    ocrTwin: { id: "pgs-fr-ocr", url: "subs-fr-pgs/fre.ocr.srt" },
  };

  // @req PLAY-TRACK-05
  it("loads a picture track's OCR twin under direct rendering, the picture itself otherwise", () => {
    const playUrl = "http://127.0.0.1:4455/playback/master.m3u8";
    const direct = sidecarSubtitleUrl(playUrl, pgs, true, "quality_switch");
    const gpu = sidecarSubtitleUrl(playUrl, pgs, false, "render_switch");
    const noTwin = sidecarSubtitleUrl(playUrl, { ...pgs, ocrTwin: null }, true, "start");
    log("urls", { direct, gpu, noTwin });
    expect(direct).toBe("http://127.0.0.1:4455/playback/object/subs-fr-pgs%2Ffre.ocr.srt");
    expect(gpu).toBe("http://127.0.0.1:4455/playback/object/subs-fr-pgs%2Ffre.sup");
    expect(noTwin).toBe("http://127.0.0.1:4455/playback/object/subs-fr-pgs%2Ffre.sup");
  });
});
