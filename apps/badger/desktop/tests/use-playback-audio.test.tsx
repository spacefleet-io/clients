// @vitest-environment jsdom
/**
 * @test-id DESKTOP-PLAYBACK-AUDIO-001
 * @level unit (jsdom)
 * @req LIB-LOAD-02[badger-desktop]
 *
 * The player mounts with a title that has no segment lists, and Play adds them to the same track ids. The audio options
 * must carry them in the very render that brings them, or the stream session finds no audio and nothing plays.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { AudioTrack } from "@/lib/libraryDb";
import { usePlaybackAudio } from "../src/renderer/src/lib/usePlaybackAudio";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const lists = {
  en: [{ key: "en-1", sizeBytes: 1, startSeconds: 0 }],
  fr: [{ key: "fr-1", sizeBytes: 1, startSeconds: 0 }],
};
const track = (id: string, isDefault: boolean, chunks: AudioTrack["chunks"]): AudioTrack => ({
  id,
  mediaId: "m1",
  episodeId: null,
  fileId: null,
  label: id,
  language: id,
  isDefault,
  source: "ingest",
  codec: null,
  initKey: `init-${id}`,
  initSize: null,
  durationSeconds: null,
  totalSize: null,
  chunks,
});
const withoutLists = () => [track("en", true, []), track("fr", false, [])];
const withLists = () => [track("en", true, lists.en), track("fr", false, lists.fr)];

type Seen = ReturnType<typeof usePlaybackAudio> & { audioTracks: AudioTrack[] };

const mount = () => {
  const commits: Seen[] = [];
  const Probe = (props: { audioTracks: AudioTrack[]; preferred: string | null }) => {
    const audio = usePlaybackAudio({ audioTracks: props.audioTracks, preferredAudioLanguage: props.preferred, episodeId: null });
    commits.push({ ...audio, audioTracks: props.audioTracks });
    return null;
  };
  const root = createRoot(document.createElement("div"));
  return {
    render: (audioTracks: AudioTrack[], preferred: string | null = null) =>
      act(async () => root.render(<Probe audioTracks={audioTracks} preferred={preferred} />)),
    commits,
    last: () => commits[commits.length - 1],
    unmount: () => act(async () => root.unmount()),
  };
};

it("gives the segment lists in the render that brings them, and keeps the options through an unchanged refresh", async () => {
  const player = mount();
  await player.render(withoutLists());
  const played = withLists();
  await player.render(played);
  const renders = player.commits.filter((seen) => seen.audioTracks === played);
  console.info(`[playback-audio] chunks per render=${JSON.stringify(renders.map((seen) => seen.audioOptions.map((o) => o.chunks?.length)))}`);
  expect(renders.length).toBeGreaterThan(0);
  for (const seen of renders) expect(seen.audioOptions.map((option) => option.chunks)).toEqual([lists.en, lists.fr]);

  const held = player.last().audioOptions;
  await player.render(withLists());
  expect(player.last().audioOptions).toBe(held);
  // @bugfix @regression-proof 1f6081e8 (mpv-launch-loop-from-controller-mount-storm): one setter for every render.
  expect(new Set(player.commits.map((seen) => seen.setPickedAudioId)).size).toBe(1);
  await player.unmount();
});

it("starts in the remembered language, then holds the track in play", async () => {
  const player = mount();
  await player.render(withoutLists(), "fr");
  await player.render(withLists(), "fr");
  console.info(`[playback-audio] selected=${player.last().selectedAudioId}`);
  expect(player.last().selectedAudioId).toBe("fr");

  await player.render(withLists(), "en");
  expect(player.last().selectedAudioId).toBe("fr");
  await act(async () => player.last().setPickedAudioId("en"));
  expect(player.last().selectedAudioId).toBe("en");
  await player.unmount();
});
