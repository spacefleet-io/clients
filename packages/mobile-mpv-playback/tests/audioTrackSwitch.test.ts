/**
 * @test-id MOBILE-AUDIO-TRACK-SWITCH-001
 * @level unit
 * @bugfix @regression-proof
 *
 * Why exists (#8033): mpv refreshes a newly selected audio track with a seek to about `time-pos - 1 s`. In a film's
 * first second FFmpeg's HLS demuxer refuses that seek, and playback jumps ahead or loses its sound. The switch waits
 * until the position is safe.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioTrackSwitch } from "../src/audioTrackSwitch";
import type { PlaybackSnapshot } from "../src/types";

const player = (position: number) => {
  const state = { position, cacheEnd: position + 16, failReads: false, calls: [] as number[], seeks: [] as Array<[number, string | null]> };
  const audio = new AudioTrackSwitch({
    getTimePos: async () => {
      if (state.failReads) throw new Error("no file loaded");
      return state.position;
    },
    getPlaybackSnapshot: async () => ({ position: state.position, duration: 1200, cacheEnd: state.cacheEnd, eof: false }) as PlaybackSnapshot,
    seekRelative: async (seconds, mode) => {
      console.info(`[audio-track-switch] seek ${seconds} ${mode} after aids=${JSON.stringify(state.calls)}`);
      state.seeks.push([seconds, mode]);
      return true;
    },
    setAudioTrack: async (id: number) => {
      console.info(`[audio-track-switch] set aid=${id} at ${state.position}s`);
      state.calls.push(id);
      return true;
    },
  });
  return { state, audio };
};

describe("an audio pick at the start of a film waits until 1.25 s", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const wait = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms);

  /** @req PLAY-TRACK-14[badger-mobile,badger-tv] */
  it("holds a pick made at 0.2 s, then switches once", async () => {
    const { state, audio } = player(0.2);
    audio.pick(2);
    await wait();
    expect(state.calls).toEqual([]);
    state.position = 1.24;
    await wait();
    expect(state.calls).toEqual([]);
    state.position = 1.25;
    await wait();
    await wait();
    expect(state.calls).toEqual([2]);
  });

  /** @req PLAY-TRACK-14[badger-mobile,badger-tv] */
  it("switches at once later in the film", async () => {
    const { state, audio } = player(600);
    audio.pick(3);
    await wait(0);
    expect(state.calls).toEqual([3]);
    expect(state.seeks, "mpv still reads ahead: nothing to restart").toEqual([]);
  });

  /** @bugfix audio-switch-stalls-after-read-to-end @regression-proof #8181 @req PLAY-TRACK-14[badger-mobile,badger-tv] */
  it("seeks in place after a switch once mpv has read the film to its end", async () => {
    const { state, audio } = player(1190);
    state.cacheEnd = 1199.98;
    audio.pick(3);
    await wait(0);
    expect(state.calls).toEqual([3]);
    expect(state.seeks).toEqual([[0, "relative+exact"]]);
  });

  /** @req PLAY-TRACK-14[badger-mobile,badger-tv] */
  it("only the newest held pick is applied", async () => {
    const { state, audio } = player(0);
    audio.pick(2);
    await wait();
    audio.pick(3);
    state.position = 5;
    await wait();
    expect(state.calls).toEqual([3]);
  });

  /** @req PLAY-TRACK-14[badger-mobile,badger-tv] */
  it("a closed player or the next episode drops the held pick", async () => {
    const { state, audio } = player(0);
    audio.pick(2);
    audio.cancel();
    state.position = 5;
    await wait();
    expect(state.calls).toEqual([]);
  });

  /** @req PLAY-TRACK-14[badger-mobile,badger-tv] */
  it("keeps waiting while the position cannot be read (a quality switch reloading the file)", async () => {
    const { state, audio } = player(5);
    state.failReads = true;
    audio.pick(2);
    await wait();
    expect(state.calls).toEqual([]);
    state.failReads = false;
    await wait();
    expect(state.calls).toEqual([2]);
  });
});
