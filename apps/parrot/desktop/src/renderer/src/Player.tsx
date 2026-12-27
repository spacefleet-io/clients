import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocalArtwork, useMediaSession } from "@space/media-session/react";
import {
  advance,
  currentEntry,
  HISTORY_POSITION_EVERY_MS,
  nextRepeatMode,
  parrotAlbumLoudness,
  parrotEvenVolumeLimits,
  parrotLoudnessMode,
  parrotPlaybackGainDb,
  previousAction,
  setRepeat,
  setShuffle,
  transportState,
  type PlayQueue,
} from "@space/parrot-core";
import { GaplessEngine, type GaplessContext, type GaplessElement, type GaplessLimiter } from "@space/parrot-core/gapless";
import { createSongLag, type SongLag } from "@space/parrot-core/songLag";
import { playbackLagWarnText } from "@space/shared/playbackLag";
import { ParrotNetworkReturn } from "@space/parrot-core/networkReturn";
import { effectiveVolume, usePersistedVolume, VolumeControl } from "@space/ui";
import { ParrotPlayerBar } from "@space/ui/parrot/screens";
import type { ParrotLibraryTrack } from "@space/parrot-ingest";
import type { ParrotDesktopAlbum } from "../../shared/ipc";
import { coverArtwork } from "./coverArtwork";
import { useEvenVolume, type EvenVolumeOwner } from "./evenVolume";
import limiterWorkletUrl from "./limiterWorklet?worker&url";
import { holdMeasuring, measureDecodedLoudness, useMeasuredLoudness, withMeasuredLoudness } from "./loudness";
import type { Translate } from "./i18n";

/** Ten seconds of silence (8 kHz, 8-bit mono WAV) for the media session's anchor element: long enough for Chromium to treat it as a real player. */
const SILENT_WAV_URL = (() => {
  const samples = 8000 * 10;
  const bytes = new Uint8Array(44 + samples).fill(0x80, 44);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(new Blob([bytes], { type: "audio/wav" })) : "";
})();

/** The limiter of "Even out volume" at Loud (`./limiterWorklet`) on the player's output. */
const createLimiter = async (ctx: GaplessContext): Promise<GaplessLimiter> => {
  const context = ctx as unknown as AudioContext;
  await context.audioWorklet.addModule(limiterWorkletUrl);
  const node = new AudioWorkletNode(context, "parrot-limiter", { outputChannelCount: [2] });
  return Object.assign(node as unknown as GaplessLimiter, { setLimiting: (on: boolean) => node.port.postMessage({ limiting: on }) });
};

type PlayerProps = {
  t: Translate;
  /** The signed-in account and its listening profile: "Even out volume" is kept per profile (ACCT-SQUAD-03). */
  userId: string;
  profile: EvenVolumeOwner;
  queue: PlayQueue<ParrotLibraryTrack>;
  onQueue: (queue: PlayQueue<ParrotLibraryTrack>) => void;
  onPlaying: (playing: boolean) => void;
  /** Where to start the entry with this key, once its file is loaded ("Resume 1:18"). */
  startAt: { key: number; ms: number } | null;
  /** How far the playing song got: written to the listening history now and then and on pause. */
  onPosition: (track: ParrotLibraryTrack, ms: number) => void;
  /** The album's own pictures (PAR-META-04): `coverThumbUrl` for the bar, `coverUrl` for the media panel; null = drawn. */
  coverFor: (albumId: string) => Pick<ParrotDesktopAlbum, "coverUrl" | "coverThumbUrl"> | undefined;
  /** PAR-META-20: the album's cover is still on its way: the bar's cover shimmers. */
  coverFetching?: (albumId: string) => boolean;
  onOpen: (tab: "lyrics" | "queue" | null) => void;
  /** The playing song's artist or album name was clicked (PAR-NAV-05). */
  onOpenArtist?: (id: string) => void;
  onOpenAlbum?: (id: string) => void;
  openTab: "lyrics" | "queue" | null;
  like?: (track: ParrotLibraryTrack) => ReactNode;
  /** The playing song's time, for the synced lyrics (PAR-LYR-01). */
  onClock?: (ms: number) => void;
  /** Filled with a seek the now-playing page uses when a lyrics line is clicked. */
  seekRef?: { current: ((ms: number) => void) | null };
  /** Filled with the bar's play/pause, for Home's card: Pause while its album plays, Resume once paused (PAR-HOME-01). */
  toggleRef?: { current: (() => void) | null };
};

/**
 * The in-app player (PAR-PLAY-01) behind the bottom bar of the approved design (PAR-LOOK-01): it plays the queue's
 * current song through the local playback server and drives the shared `ParrotPlayerBar`, shuffle and repeat included.
 */
export default function Player({ t, userId, profile, queue, onQueue, onPlaying, startAt, onPosition, coverFor, coverFetching, onOpen, onOpenArtist, onOpenAlbum, openTab, like, onClock, seekRef, toggleRef }: PlayerProps) {
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(false);
  const lastSaved = useRef(0);
  // Bumped whenever the engine used up the song set to follow (it joined it, or a load took it over as the song to
  // play). The same entry following itself (repeat one, or repeat all on a one-song queue) leaves the queue as it was,
  // so this is what sets the next loop up again (PAR-PLAY-16).
  const [rearm, setRearm] = useState(0);
  const entry = currentEntry(queue);
  const track = entry?.track;
  // The player's own level, remembered on this computer (PAR-PLAY-05). It scales the output only, on top of each
  // song's even-volume gain (PAR-PLAY-03), and changes at once.
  const volume = usePersistedVolume("parrot.player.volume");
  // The engine's callbacks read the latest props through this, since the engine outlives renders.
  const latest = useRef({ queue, onQueue, onPosition, onClock, track });
  latest.current = { queue, onQueue, onPosition, onClock, track };

  // PAR-PLAY-03 item 1: songs play gaplessly through the shared Web Audio engine.
  const engineRef = useRef<GaplessEngine | null>(null);
  const networkReturnRef = useRef<ParrotNetworkReturn | null>(null);
  // PLAY-LAG-01: a song that keeps waiting for data, or takes 10 s to sound, sends one anonymous warning; the window's
  // console warnings are the error reports (REL-LOG-06), the info detail line rides in their trail.
  const lagRef = useRef<SongLag | null>(null);
  if (!lagRef.current) {
    lagRef.current = createSongLag({
      info: (line) => console.info(`[player] ${line}`),
      report: (report) => console.warn(`[player] ${playbackLagWarnText(report.cause)}`),
    });
  }
  const lag = lagRef.current;
  if (!engineRef.current) {
    engineRef.current = new GaplessEngine({
      createContext: () => new AudioContext({ latencyHint: "playback" }) as unknown as GaplessContext,
      createLimiter,
      createElement: () => new Audio() as unknown as GaplessElement,
      fetchBytes: async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.arrayBuffer();
      },
      events: {
        onPlaying: (on) => {
          setPlaying(on);
          lag.playing(on, Date.now());
        },
        onTime: (seconds) => {
          setPosition(seconds);
          const { track: playingTrack, onClock: clock, onPosition: save } = latest.current;
          lag.tick(Date.now(), seconds, playingTrack?.durationMs ? playingTrack.durationMs / 1000 : null);
          const ms = seconds * 1000;
          clock?.(ms);
          if (playingTrack && Math.abs(ms - lastSaved.current) >= HISTORY_POSITION_EVERY_MS) {
            lastSaved.current = ms;
            save(playingTrack, ms);
          }
        },
        onDuration: setDuration,
        onAdvance: (key) => {
          // The next song already sounds, joined to the last one: the queue follows it.
          lag.song(Date.now(), true);
          lastSaved.current = 0;
          setRearm((count) => count + 1);
          const following = advance(latest.current.queue, "ended");
          if (following && following !== latest.current.queue && currentEntry(following)?.key === key) latest.current.onQueue(following);
          else console.info(`[player] joined ${JSON.stringify({ key, sameEntry: following === latest.current.queue })}`);
        },
        onEnd: () => next("ended"),
        onError: () => {
          window.parrot.songStartWaiting?.(false, "failed");
          setError(true);
          networkReturnRef.current?.songFailed();
        },
        onDecoded: (key, buffer) => {
          // A song with no loudness yet is measured from this decode and evened from now on (PAR-PLAY-03 item 2).
          const decodedTrack = latest.current.queue.entries.find((queued) => queued.key === key)?.track;
          if (decodedTrack && withMeasuredLoudness(decodedTrack).gainDb === null) measureDecodedLoudness(decodedTrack.id, buffer as unknown as AudioBuffer);
        },
        onStarted: () => {
          lag.started(Date.now());
          // PAR-PLAY-17: the song sounds, the background transfers held for its start go.
          window.parrot.songStartWaiting?.(false, "sounded");
        },
        onBuffering: (waiting) => lag.buffering(waiting, Date.now()),
        // PAR-PLAY-18: the background measuring leaves the connection to a song that is still loading.
        onFilling: holdMeasuring,
        onSeek: () => lag.seeked(Date.now()),
        log: (line) => console.info(line),
      },
    });
  }
  const engine = engineRef.current;

  // ACCT-STREAM-01..04: a song asks main for one of the profile's streams before it loads (main skips the question for
  // a song kept on this computer and reuses a place it already holds). Cancel at the limit question (every device
  // playing, ACCT-STREAM-02) closes the player; another device taking the place over pauses it, and playing again asks
  // again. ACCT-STREAM-08: pausing gives the place back at once; Play after that asks again, and Cancel stays paused.
  const holdsStream = useRef(false);
  /** The user paused while holding a place and gave it back: Play asks again (`streamResume`). */
  const pausedStream = useRef(false);
  const giveStreamBack = () => {
    pausedStream.current = false;
    if (!holdsStream.current) return;
    holdsStream.current = false;
    void window.parrot.streamRelease();
  };
  /** The user paused (button, Space, media key): the place goes back at once. */
  const pauseByUser = () => {
    engine.pause();
    const song = latest.current.track;
    if (song) onPosition(song, engine.position() * 1000);
    if (!holdsStream.current) return;
    holdsStream.current = false;
    pausedStream.current = true;
    console.info(`[stream] pause ${JSON.stringify({ trackId: song?.id ?? null })}`);
    void window.parrot.streamPause();
  };
  const closePlayer = () => {
    engine.stop();
    setPlaying(false);
    const { queue: now, onQueue: setQueue } = latest.current;
    setQueue({ ...now, entries: [], queued: [], position: -1 });
  };
  /** True once this song may play; false (the player closed) when the user chose Cancel. */
  const askStream = async (song: ParrotLibraryTrack): Promise<boolean> => {
    pausedStream.current = false;
    const answer = await window.parrot.streamAcquire(song.id);
    console.info(`[stream] acquire ${JSON.stringify({ trackId: song.id, answer })}`);
    if (answer === "cancel") {
      closePlayer();
      return false;
    }
    holdsStream.current = true;
    return true;
  };
  /** Play after the user's pause: true once the place is back; false (still paused) when the user chose Cancel. */
  const resumeStream = async (song: ParrotLibraryTrack): Promise<boolean> => {
    const answer = await window.parrot.streamResume(song.id);
    console.info(`[stream] resume ${JSON.stringify({ trackId: song.id, answer })}`);
    if (answer === "cancel") return false;
    pausedStream.current = false;
    holdsStream.current = true;
    return true;
  };
  useEffect(
    () =>
      window.parrot.onStreamState((state) => {
        if (state.kind !== "takenOver") return;
        console.info(`[stream] taken over ${JSON.stringify(state.device)}`);
        holdsStream.current = false;
        engine.pause();
      }),
    [engine]
  );
  // PAR-PLAY-12: a song that could not load because the network was gone loads again when it comes back, where it
  // stopped, so the album goes on by itself; a song the user paused stays paused. The queue is never touched.
  // `online` fires as soon as a link is up, often before traffic flows: the API is probed (up to about 2 minutes) and
  // the song loads again at the first answer, or when its offline load fails after that.
  useEffect(() => {
    const networkReturn = new ParrotNetworkReturn({
      probe: () => window.parrot.networkUsable(),
      retry: () => {
        const retried = engine.retry();
        console.info(`[player] network back ${JSON.stringify({ key: engine.currentKey, retried })}`);
        if (retried) {
          setError(false);
          // The reload may take over the song set to follow: it is set again.
          setRearm((count) => count + 1);
        }
        return retried;
      },
      log: (line) => console.info(line),
    });
    networkReturnRef.current = networkReturn;
    const back = () => {
      console.info("[player] online: checking the network carries traffic");
      networkReturn.back();
    };
    window.addEventListener("online", back);
    return () => {
      window.removeEventListener("online", back);
      networkReturn.stop();
      if (networkReturnRef.current === networkReturn) networkReturnRef.current = null;
    };
  }, [engine]);
  useEffect(
    () => () => {
      engine.stop();
      giveStreamBack();
    },
    [engine]
  );
  const play = async () => {
    if (!holdsStream.current && track) {
      const allowed = pausedStream.current ? await resumeStream(track) : await askStream(track);
      if (!allowed) return;
    }
    // A song that could not be played loads again on Play (PAR-PLAY-16): its error goes until it fails again, and the
    // song set to follow (which that load may take over) is set again.
    setError(false);
    engine.play();
    setRearm((count) => count + 1);
  };

  // PAR-PLAY-03 item 2: songs play as recorded unless "Even out volume" is on. On, each song is brought to the level
  // picked: a whole album in order plays at its album value, keeping its own loud and quiet songs; shuffle or a mixed
  // queue plays every song at its track value. Loud lifts past the peaks, so the limiter runs.
  useMeasuredLoudness();
  const evenVolume = useEvenVolume(userId, profile);
  const loudnessMode = parrotLoudnessMode(queue);
  const albumLoudness = parrotAlbumLoudness(queue.entries.map((queued) => withMeasuredLoudness(queued.track)));
  const gainFor = (song: ParrotLibraryTrack) => parrotPlaybackGainDb(withMeasuredLoudness(song), loudnessMode, albumLoudness, evenVolume);
  const currentGain = track ? gainFor(track) : 0;
  const limiting = parrotEvenVolumeLimits(evenVolume);
  useEffect(() => {
    engine.setLimiting(limiting);
  }, [limiting, engine]);
  useEffect(() => {
    engine.setCurrentGain(currentGain);
  }, [currentGain, engine]);

  useEffect(() => {
    if (!seekRef) return;
    seekRef.current = (ms) => engine.seek(ms / 1000);
    return () => {
      seekRef.current = null;
    };
  }, [seekRef, engine]);

  useEffect(() => {
    onPlaying(playing);
  }, [playing, onPlaying]);

  useEffect(() => {
    engine.setVolume(effectiveVolume(volume));
  }, [volume.volume, volume.muted, engine]);

  // Chromium keeps the system media session (MPRIS / SMTC / Now Playing) only around a media element: Web Audio alone
  // drops it the moment it pauses, and a media key could not resume. A silent looping element plays and pauses with the
  // engine so the session stays while paused, and lets go when no song is left (PLAY-OSMEDIA-01).
  const anchor = useRef<HTMLAudioElement | null>(null);
  const hasTrack = !!track;
  useEffect(() => {
    if (!anchor.current) anchor.current = Object.assign(new Audio(), { loop: true });
    const element = anchor.current;
    if (!hasTrack) {
      element.pause();
      element.removeAttribute("src");
      element.load();
      giveStreamBack();
      return;
    }
    if (!element.getAttribute("src")) element.src = SILENT_WAV_URL;
    if (playing) element.play().catch(() => undefined);
    else element.pause();
  }, [playing, hasTrack]);
  useEffect(() => () => anchor.current?.pause(), []);

  // A new entry (not only a new song: repeat-one replays the same entry) loads its file and plays, unless the engine
  // already moved onto it gaplessly.
  useEffect(() => {
    if (!track?.fileId || !entry) return;
    const song = track;
    const fileId = track.fileId;
    if (engine.currentKey === entry.key) {
      // Joined gaplessly: a streamed song after a kept one still needs its place (main answers at once when held).
      void askStream(song);
      return;
    }
    let cancelled = false;
    // PAR-PLAY-17: from here to its first sound, the background transfers wait (main caps it at 15 s).
    window.parrot.songStartWaiting?.(true);
    setError(false);
    setPosition(0);
    lastSaved.current = 0;
    void (async () => {
      if (!(await askStream(song))) return;
      const url = await window.parrot.playbackUrl(fileId);
      if (cancelled) return;
      const from = startAt && startAt.key === entry.key ? startAt.ms : 0;
      lag.song(Date.now(), true);
      engine.load({ key: entry.key, url, durationMs: song.durationMs, gainDb: gainFor(song) }, from);
      setRearm((count) => count + 1);
    })();
    return () => {
      cancelled = true;
      // Another song, or the player closed: this start no longer holds anything (no-op once it sounded).
      window.parrot.songStartWaiting?.(false, "abandoned");
    };
  }, [entry?.key, track?.id]);

  // The song after this one (repeat one, or repeat all on a one-song queue: this one again) is decoded ahead so it joins
  // with no gap, and again after each join.
  const following = advance(queue, "ended");
  const nextEntry = following ? currentEntry(following) : null;
  const nextFileId = nextEntry?.track.fileId ?? null;
  const nextGain = nextEntry ? gainFor(nextEntry.track) : 0;
  useEffect(() => {
    if (!nextEntry || !nextFileId) {
      engine.setNext(null);
      return;
    }
    let cancelled = false;
    void window.parrot.playbackUrl(nextFileId).then((url) => {
      if (!cancelled) engine.setNext({ key: nextEntry.key, url, durationMs: nextEntry.track.durationMs, gainDb: nextGain });
    });
    return () => {
      cancelled = true;
    };
  }, [nextEntry?.key, nextFileId, entry?.key, nextGain, rearm]);

  const next = (reason: "ended" | "skip") => {
    const { queue: now, onQueue: setQueue } = latest.current;
    const after = advance(now, reason);
    console.info(`[player] next ${JSON.stringify({ reason, repeat: now.repeat, songs: now.entries.length, position: now.position, outcome: !after ? "stop" : after === now ? "again" : "move" })}`);
    if (!after) {
      engine.pause();
      // The queue is over: the place goes back; playing again asks again.
      giveStreamBack();
      return;
    }
    if (after === now) {
      // The same entry again (repeat one, or repeat all on a one-song queue, PAR-PLAY-16): from the start. A song
      // that could not be played loads again; the song to follow is set again after it. Next after the queue ended or
      // was taken over asks for the place first, like Play (ACCT-STREAM-01..04).
      void (async () => {
        const song = latest.current.track;
        if (!holdsStream.current && song && !(await askStream(song))) return;
        setError(false);
        engine.seek(0);
        engine.play();
        setRearm((count) => count + 1);
      })();
      return;
    }
    setQueue(after);
  };
  const previous = () => {
    // PAR-PLAY-09: past the first 3 s the song starts over, else the song before plays.
    const action = previousAction(queue, engine.position());
    if (action.kind === "restart") engine.seek(0);
    else onQueue(action.queue);
  };
  const { canNext, canPrevious } = transportState(queue);

  // The panel shows the large cover, read into a blob: picture the window holds (PLAY-OSMEDIA-01 item 2).
  const artworkUrl = useLocalArtwork(track ? coverFor(track.albumId)?.coverUrl : null, coverArtwork);

  // PLAY-OSMEDIA-01: media keys, headset buttons and the OS panel (MPRIS / SMTC / Now Playing via Chromium) drive this
  // player. Paused keeps the session so a key can resume; no song (stopped) releases it.
  useMediaSession(
    {
      status: !track ? "none" : playing ? "playing" : "paused",
      info: track ? { title: track.title, artist: track.artistName, album: track.albumTitle, ...(artworkUrl ? { artworkUrl } : {}) } : null,
      positionS: position,
      durationS: Number.isFinite(duration) && duration > 0 ? duration : track?.durationMs ? track.durationMs / 1000 : undefined,
      rate: 1,
      canNext,
      canPrevious,
      canSeek: !error,
    },
    {
      play: () => void play(),
      pause: pauseByUser,
      stop: () => {
        engine.stop();
        setPlaying(false);
        giveStreamBack();
        onQueue({ ...queue, entries: [], queued: [], position: -1 });
      },
      next: () => next("skip"),
      previous,
      seekTo: (seconds) => engine.seek(seconds),
    }
  );

  const toggle = () => {
    if (playing) pauseByUser();
    else void play();
  };
  // The toggle reads this render's state, so the ref is refilled after every render.
  useEffect(() => {
    if (!toggleRef) return;
    toggleRef.current = toggle;
    return () => {
      toggleRef.current = null;
    };
  });
  // The engine plays through Web Audio, outside the page. This hidden marker carries no sound: it answers the
  // media-element questions tests ask (currentTime, paused, volume) from the engine.
  const marker = useCallback(
    (node: HTMLSpanElement | null) => {
      if (!node || "currentTime" in node) return;
      Object.defineProperties(node, {
        currentTime: { get: () => engine.position(), set: (seconds: number) => engine.seek(seconds) },
        paused: { get: () => !engine.playing },
        volume: { get: () => engine.outputVolume, set: (level: number) => engine.setVolume(level) },
        muted: { get: () => engine.outputVolume === 0, set: (muted: boolean) => muted && engine.setVolume(0) },
      });
    },
    [engine]
  );
  const element = <span hidden ref={marker} data-testid="player-audio" />;
  if (!track || !entry) return element;
  const durationMs = Number.isFinite(duration) && duration > 0 ? duration * 1000 : (track.durationMs ?? 0);
  return (
    <>
      {element}
      <ParrotPlayerBar
        track={track}
        coverSrc={coverFor(track.albumId)?.coverThumbUrl}
        coverFetching={coverFetching?.(track.albumId)}
        playing={playing}
        positionMs={position * 1000}
        durationMs={durationMs}
        error={error}
        shuffle={queue.shuffle}
        repeat={queue.repeat}
        canPrevious={canPrevious}
        canNext={canNext}
        labels={{
          play: t("player.play"),
          pause: t("player.pause"),
          previous: t("player.previous"),
          next: t("player.next"),
          shuffle: t("player.shuffle"),
          repeatOff: t("player.repeatOff"),
          repeatAll: t("player.repeatAll"),
          repeatOne: t("player.repeatOne"),
          seek: t("player.seek"),
          lyrics: t("player.lyrics"),
          queue: t("player.queue"),
          openNowPlaying: t("player.openNowPlaying"),
          error: t("player.error"),
        }}
        onToggle={toggle}
        onPrevious={previous}
        onNext={() => next("skip")}
        onShuffle={() => onQueue(setShuffle(queue, !queue.shuffle))}
        onRepeat={() => onQueue(setRepeat(queue, nextRepeatMode(queue.repeat)))}
        onSeek={(fraction) => {
          if (durationMs) engine.seek((fraction * durationMs) / 1000);
        }}
        onOpen={onOpen}
        onOpenArtist={onOpenArtist}
        onOpenAlbum={onOpenAlbum}
        openTab={openTab}
        like={like?.(track)}
        volume={
          <VolumeControl
            volume={volume.volume}
            muted={volume.muted}
            onVolumeChange={volume.setVolume}
            onToggleMute={volume.toggleMute}
            labels={{ volume: t("player.volume"), mute: t("player.mute"), unmute: t("player.unmute") }}
            testId="player-volume"
          />
        }
      />
    </>
  );
}
