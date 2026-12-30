// @space/mobile-audio-playback: the in-app music player of the suite phone apps (Parrot, PAR-PLAY-01). Android: one
// Media3 ExoPlayer in a MediaSessionService; iPhone (ios/AudioPlayback): an AVQueuePlayer with the same queue rules,
// even volume and limiter. Music keeps playing in the background with notification / lock-screen and headset controls
// (PAR-PLAY-03). Items are URLs the player can stream with byte ranges (the loopback media proxy).
import { AppRegistry, DeviceEventEmitter, NativeModules, Platform, type EmitterSubscription } from "react-native";
import { createJsKeeper, KEEP_JS_TASK } from "./keepJsRunning";

export { OpusCopyUnsupportedError, withOpusCopy, type OpusCopy, type OpusCopyRequest } from "./opusCopy";

export type AudioQueueItem = {
  id: string;
  url: string;
  mimeType?: string;
  title: string;
  artist?: string;
  album?: string;
  /** The cover the notification and lock-screen card show: a local `file://` picture on the device, never a remote URL. */
  artworkUri?: string;
  /** The song's even-volume gain in dB (PAR-PLAY-03 item 2), applied from its first sample; absent = as recorded. */
  gainDb?: number;
  /** Names this queue entry for the app: the state's `key` (the song playing), `nextKey` and `previousKey` (its neighbours). */
  key?: string;
};

export type AudioPlaybackState = {
  state: "idle" | "buffering" | "ready" | "ended";
  playing: boolean;
  playWhenReady: boolean;
  /**
   * A phone call, an alarm or a voice assistant holds the music back for a moment (PLAY-FOCUS-01 item 2): no sound,
   * `playWhenReady` stays true and the player plays again by itself when that moment ends.
   */
  suppressed: boolean;
  positionMs: number;
  /** -1 until the player knows it. */
  durationMs: number;
  index: number;
  count: number;
  /** The `key` of the song playing, null when it has none. */
  key?: string | null;
  /** The `key` of the song that plays after it (shuffle and repeat included), null when none or it has no key. */
  nextKey?: string | null;
  /** The `key` of the song Previous goes back to (shuffle and repeat included), null when none or it has no key. */
  previousKey?: string | null;
  mediaId: string | null;
  /** Media3 error code name (e.g. `ERROR_CODE_IO_CLEARTEXT_NOT_PERMITTED`) of the last failure, else null. The
   * iPhone maps its AVFoundation errors onto the same names. */
  error: string | null;
  /** Shuffle is on: the queue plays in an order Media3 draws, starting from the current song. */
  shuffle: boolean;
  repeat: AudioRepeatMode;
};

export type AudioRepeatMode = "off" | "all" | "one";

/**
 * The play/pause button shows pause: the music plays or is about to (buffering). A moment's hold (a call) shows play,
 * like the operating system's card, since nothing sounds then (PLAY-FOCUS-01 item 5); so does the end of the queue.
 */
export const showsPause = (state: Pick<AudioPlaybackState, "playWhenReady" | "suppressed" | "state">): boolean =>
  state.playWhenReady && !state.suppressed && state.state !== "ended";

/** Where added songs go: "next" right after the song playing (Play next), "end" after the last one (Add to queue). */
export type AudioQueueInsert = "next" | "end";

/**
 * The whole queue the player holds ("Jump back in" saves it, PAR-HOME-02): `ids` the songs in list order, `order` the
 * play order as list indices (the shuffled order with shuffle on, else the list), `index` the current song's list
 * index (-1 when the queue is empty).
 */
export type AudioQueueSnapshot = { ids: string[]; order: number[]; index: number };

/** One stored file of a recording; `startMs` is where it starts in the whole recording. */
export type AudioRecordingPart = {
  id: string;
  url: string;
  mimeType: string;
  startMs: number;
};
/** A chapter as the system's card shows it, which may start or end in the middle of a file. */
export type AudioRecordingChapter = {
  title: string;
  startMs: number;
};
/** A recorded book (DODO-LISTEN-02). Both lists hold at least one entry: a recording without chapters is one chapter. */
export type AudioRecording = {
  parts: AudioRecordingPart[];
  chapters: AudioRecordingChapter[];
  durationMs: number;
  album: string;
  artist?: string;
  /** A local `file://` picture. */
  artworkUri?: string;
};

type NativeAudioPlayback = {
  setQueue: (itemsJson: string, startIndex: number, startPositionMs: number, orderJson: string) => Promise<AudioPlaybackState>;
  addItems: (itemsJson: string, where: AudioQueueInsert) => Promise<AudioPlaybackState>;
  play: () => Promise<AudioPlaybackState>;
  pause: () => Promise<AudioPlaybackState>;
  next: () => Promise<AudioPlaybackState>;
  previous: () => Promise<AudioPlaybackState>;
  seekTo: (positionMs: number) => Promise<AudioPlaybackState>;
  setRecording: (recordingJson: string, part: number, positionMs: number, rate: number, volume: number) => Promise<AudioPlaybackState>;
  seekToItem: (index: number, positionMs: number) => Promise<AudioPlaybackState>;
  setRate: (rate: number) => Promise<AudioPlaybackState>;
  setVolume: (volume: number) => Promise<AudioPlaybackState>;
  getState: () => Promise<AudioPlaybackState>;
  getUpNext: () => Promise<string[]>;
  getQueue: () => Promise<AudioQueueSnapshot>;
  stop: () => Promise<AudioPlaybackState>;
  setShuffle: (enabled: boolean) => Promise<AudioPlaybackState>;
  setGains: (gainsJson: string) => Promise<void>;
  setLimiting: (on: boolean) => Promise<void>;
  setRepeatMode: (mode: AudioRepeatMode) => Promise<AudioPlaybackState>;
  canShowOutputSwitcher: () => Promise<boolean>;
  showOutputSwitcher: () => Promise<boolean>;
  setKeepScreenOn: (enabled: boolean) => Promise<boolean>;
};

const native = NativeModules.AudioPlayback as NativeAudioPlayback | undefined;

const requireNative = (): NativeAudioPlayback => {
  if (!native) throw new Error("audio_playback_unavailable");
  return native;
};

export const AudioPlayback = {
  /**
   * Replaces the queue with `items` and plays `items[startIndex]` from `startPositionMs`. `order` (indices into
   * `items`, each once) turns shuffle on with exactly that play order instead of a drawn one ("Jump back in" restoring
   * a shuffled queue, PAR-HOME-01).
   */
  setQueue: (items: AudioQueueItem[], startIndex = 0, startPositionMs = 0, order?: number[]) =>
    requireNative().setQueue(JSON.stringify(items), startIndex, startPositionMs, order ? JSON.stringify(order) : ""),
  /**
   * Adds `items` without stopping the song playing, also with shuffle on: "next" plays them right after it, "end"
   * after the last song. An empty queue starts playing them.
   */
  addItems: (items: AudioQueueItem[], where: AudioQueueInsert) => requireNative().addItems(JSON.stringify(items), where),
  play: () => requireNative().play(),
  pause: () => requireNative().pause(),
  next: () => requireNative().next(),
  previous: () => requireNative().previous(),
  seekTo: (positionMs: number) => requireNative().seekTo(Math.max(0, Math.round(positionMs))),
  /**
   * Plays a recording from a moment of one of its files, as speech. The system's card, the headphones and a car then go
   * by its chapters, while `AudioPlaybackState` stays about the file playing (`index`, `positionMs`) and comes every
   * second as well. An app plays songs or recordings, not both in turn.
   */
  setRecording: (recording: AudioRecording, from: { part: number; positionMs: number }, sound: { rate: number; volume: number }) =>
    requireNative().setRecording(JSON.stringify(recording), from.part, Math.round(from.positionMs), sound.rate, sound.volume),
  /** Goes to a moment of another file of the recording, playing or paused as it was. */
  seekToItem: (index: number, positionMs: number) => requireNative().seekToItem(index, Math.round(positionMs)),
  /** The recording's speed, its pitch kept. */
  setRate: (rate: number) => requireNative().setRate(rate),
  /** From 0 to 1, apart from the phone's volume (a sleep timer's fade). */
  setVolume: (volume: number) => requireNative().setVolume(volume),
  getState: () => requireNative().getState(),
  /** The ids of the songs that play after the current one, in the player's order (shuffled, wrapping with repeat all). */
  getUpNext: () => requireNative().getUpNext(),
  /** The whole queue, list order, play order and current song (`AudioQueueSnapshot`), for "Jump back in". */
  getQueue: () => requireNative().getQueue(),
  /** Clears the queue and lets the service stop (sign out). */
  stop: () => requireNative().stop(),
  setShuffle: (enabled: boolean) => requireNative().setShuffle(enabled),
  /** Changes songs' even-volume gains by item id, the playing song's included (from its next samples). */
  setGains: (gains: Record<string, number>) => requireNative().setGains(JSON.stringify(gains)),
  /** Even out volume at Loud: the limiter keeps the lifted peaks at −1 dB (from the next samples). */
  setLimiting: (on: boolean) => requireNative().setLimiting(on),
  /** "off", "all" (the queue starts over after its last song) or "one" (the same song again). */
  setRepeatMode: (mode: AudioRepeatMode) => requireNative().setRepeatMode(mode),
  /** True where the system has its own "play on" picker (Android 11 and later, every iPhone); false without the
   * native module. */
  canShowOutputSwitcher: () => (native ? native.canShowOutputSwitcher() : Promise.resolve(false)),
  /** Opens the system's "play on" picker (Android's output switcher, the iPhone's AirPlay picker); resolves false
   * when none opened. */
  showOutputSwitcher: () => requireNative().showOutputSwitcher(),
  /** Keeps the screen awake (no screensaver, no sleep) while the app shows and `enabled` holds; resolves false when it
   * could not (no native module, no activity). */
  setKeepScreenOn: (enabled: boolean) => (native ? native.setKeepScreenOn(enabled) : Promise.resolve(false)),
  /** Every player change (play, pause, track, buffering, error). Positions between changes come from `getState`, and
   * for a recording every second. */
  onState: (listener: (state: AudioPlaybackState) => void): EmitterSubscription =>
    DeviceEventEmitter.addListener("AudioPlaybackState", listener),
};

if (Platform.OS === "android" && native) {
  const { keepJsRunning } = NativeModules.AudioPlayback as { keepJsRunning: (task: string) => void };
  const keeper = createJsKeeper(() => keepJsRunning(KEEP_JS_TASK));
  AppRegistry.registerHeadlessTask(KEEP_JS_TASK, () => keeper.task);
  AudioPlayback.onState(keeper.heard);
}
