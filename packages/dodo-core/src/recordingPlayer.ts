/**
 * A recorded audiobook in Dodo's player (DODO-LISTEN-01): its chapters, its sleep timer and the place kept in it
 * (DODO-READ-05). The computer and the phone bring the engine that plays the sound.
 *
 * The engine is given the recording's files, not its chapters: starting each chapter anew would leave gaps, and in an
 * MP3 of variable quality a jump lands only near its goal. Nothing here waits on a timer of its own, because a phone
 * with its screen off runs none: the end of the sleep timer is found when the engine says where it is.
 */
import type { BookAudio } from "@space/dodo-library-db-definition";
import { type Player, type PlayerState, PREVIOUS_RESTART_S, SLEEP_REWIND_S, sleepVolume, type SleepTimer } from "./player";
import type { ReadingPlace } from "./positions";

/** A moment of a recording, in one of its files. */
export type RecordingPoint = { part: number; positionMs: number };
export type RecordingEvent = RecordingPoint & { status: "loading" | "playing" | "paused" | "ended" | "failed" };

/** Plays the recording's files one after the other. */
export type RecordingEngine = {
  /** Plays from there. */
  load: (point: RecordingPoint, sound: { rate: number; volume: number }) => void;
  play: () => void;
  pause: () => void;
  /** Leaves the sound playing or paused as it was. */
  seek: (point: RecordingPoint) => void;
  setRate: (rate: number) => void;
  setVolume: (volume: number) => void;
  /** Lets go of the recording; `load` comes before anything else. */
  stop: () => void;
  /**
   * Hears of each change, and about every second while it plays. A system button may be behind a change. After a
   * command, nothing told is about the sound before it.
   */
  listen: (heard: (event: RecordingEvent) => void) => () => void;
};

export type RecordingStatus = RecordingEvent["status"];
export type RecordingState = PlayerState<RecordingStatus>;
export type RecordingPlayer = Player<RecordingState>;

export type RecordingPlayerOptions = Pick<BookAudio, "parts" | "chapters"> & {
  engine: RecordingEngine;
  /** Where the profile is in the book, null at its beginning. */
  place: ReadingPlace | null;
  keepPlace: (place: ReadingPlace) => void;
  rate: number;
  keepRate: (rate: number) => void;
  /** Asked at each start: a no leaves the player paused. Never rejects. */
  mayPlay: () => Promise<boolean>;
  now: () => number;
};

const KEEP_EVERY_MS = 5_000;
/** The engine speaks about every second; its place is guessed for no longer than this. */
const GUESS_FOR_MS = 2_000;
/** After a jump the engine may still tell the place it left. */
const JUMP_SETTLES_MS = 1_500;
const JUMP_NEAR_MS = 2_000;

const EXACT = /^t:(\d+)$/;
/** The exact spot in a recording, stored where an ebook has its CFI. */
export const recordingPlace = (positionMs: number, durationMs: number): ReadingPlace => ({
  cfi: `t:${Math.round(positionMs)}`,
  fraction: durationMs > 0 ? Math.min(positionMs / durationMs, 1) : 0,
});
/** A place of another file of the book has only its share of the book. */
export const recordingPositionMs = ({ cfi, fraction }: ReadingPlace, durationMs: number): number => {
  const exact = EXACT.exec(cfi)?.[1];
  return Math.min(exact === undefined ? Math.round(fraction * durationMs) : Number(exact), durationMs);
};

export const createRecordingPlayer = (options: RecordingPlayerOptions): RecordingPlayer => {
  const { parts, engine, now, keepRate, mayPlay } = options;
  const durationMs = parts.reduce((total, part) => total + part.durationMs, 0);
  const chapters = options.chapters.length > 1 ? options.chapters : [];
  const titles = chapters.map(({ title }) => title);

  let status: RecordingStatus = "paused";
  let rate = options.rate;
  /** The last place known, and when it was. */
  let knownMs = options.place ? recordingPositionMs(options.place, durationMs) : 0;
  let knownAt = 0;
  let keptMs = knownMs;
  let isLoaded = false;
  /** It failed: it hears nothing more until it is loaded anew. */
  let isBroken = false;
  /** Waiting for `mayPlay`: what the engine says of itself meanwhile is about the time before. */
  let isAsking = false;
  /** Grows with each start and stop: a late yes starts nothing. */
  let turn = 0;
  let jumpEndsAt = 0;
  let sleep: SleepTimer | null = null;
  /** The end of the chapter the timer waits for. */
  let sleepMs = 0;
  let volume = 1;

  const listeners = new Set<() => void>();
  const isActive = () => status === "playing" || status === "loading";
  const positionMs = () => (status === "playing" ? Math.min(knownMs + Math.min(now() - knownAt, GUESS_FOR_MS) * rate, durationMs) : knownMs);

  /** The chapter of a place; what comes before the first one belongs to it. */
  const chapterAt = (ms: number): number => Math.max(chapters.findLastIndex(({ startMs }) => startMs <= ms), 0);
  const startOf = (chapter: number): number => (chapter > 0 ? chapters[chapter]!.startMs : 0);
  const endOf = (chapter: number): number => chapters[chapter + 1]?.startMs ?? durationMs;

  const read = (): RecordingState => {
    const at = positionMs();
    const chapter = chapterAt(at);
    return {
      status,
      rate,
      chapters: titles,
      chapter: chapters.length ? chapter : null,
      positionS: (at - startOf(chapter)) / 1000,
      durationS: (endOf(chapter) - startOf(chapter)) / 1000,
      hasNextChapter: chapter + 1 < chapters.length,
      sleep,
    };
  };
  let state = read();
  const changed = () => {
    state = read();
    for (const listener of listeners) listener();
  };

  const pointAt = (ms: number): RecordingPoint => {
    let startMs = 0;
    let part = 0;
    while (part + 1 < parts.length && startMs + parts[part]!.durationMs <= ms) startMs += parts[part++]!.durationMs;
    return { part, positionMs: Math.round(ms - startMs) };
  };
  const msOf = ({ part, positionMs: inPart }: RecordingPoint): number => {
    let startMs = 0;
    for (let index = 0; index < part; index++) startMs += parts[index]!.durationMs;
    // A file can turn out a little longer than its header said.
    return startMs + Math.min(inPart, parts[part]!.durationMs);
  };

  const know = (ms: number) => {
    knownMs = ms;
    knownAt = now();
  };
  const keep = () => {
    if (knownMs === keptMs) return;
    keptMs = knownMs;
    options.keepPlace(recordingPlace(knownMs, durationMs));
  };
  const jumpTo = (ms: number) => {
    know(Math.min(Math.max(ms, 0), durationMs));
    if (status === "ended") status = "paused";
    if (sleep === "chapter") sleepMs = endOf(chapterAt(knownMs));
    if (isLoaded && !isBroken) {
      jumpEndsAt = now() + JUMP_SETTLES_MS;
      engine.seek(pointAt(knownMs));
    }
    keep();
    changed();
  };

  const sleepLeftS = () => {
    if (!sleep) return Number.POSITIVE_INFINITY;
    return sleep === "chapter" ? (sleepMs - positionMs()) / 1000 / rate : (sleep.endsAt - now()) / 1000;
  };
  /** Gives the sound the timer leaves. */
  const fade = () => {
    const wanted = sleepVolume(sleepLeftS());
    if (wanted === volume) return;
    volume = wanted;
    if (isLoaded && !isBroken) engine.setVolume(volume);
  };
  const wake = () => {
    if (sleep && sleepLeftS() <= 0) sleep = null;
    fade();
  };
  const fallAsleep = () => {
    // The end of a chapter is found just after it, in the next one.
    const from = sleep === "chapter" ? Math.min(knownMs, sleepMs) : knownMs;
    const start = startOf(chapterAt(Math.max(from - 1, 0)));
    engine.pause();
    status = "paused";
    sleep = null;
    jumpTo(Math.max(from - SLEEP_REWIND_S * 1000 * rate, start));
    fade();
  };

  const unlisten = engine.listen((event) => {
    if (!isLoaded || isAsking) return;
    const sounds = event.status === "playing" || event.status === "loading";
    if (isBroken && !sounds) return;
    const ms = event.status === "ended" ? durationMs : msOf(event);
    const isOld = now() < jumpEndsAt && Math.abs(ms - knownMs) > JUMP_NEAR_MS;
    if (isOld && event.status === "ended") return;
    if (event.status !== "failed" && !isOld && !isBroken) know(ms);
    // Started by a button of the system or by the engine itself: it asks first, like any start.
    if (sounds && !isActive()) {
      engine.pause();
      status = "paused";
      return play();
    }
    status = event.status;
    if (status === "failed") isBroken = true;
    if (sleep && (status === "playing" ? sleepLeftS() <= 0 : status === "ended" && sleep === "chapter")) return fallAsleep();
    if (status === "playing") fade();
    if (status !== "playing" || Math.abs(knownMs - keptMs) >= KEEP_EVERY_MS) keep();
    changed();
  });

  const play = () => {
    if (isActive()) return;
    if (knownMs >= durationMs) jumpTo(0);
    status = "loading";
    isAsking = true;
    const mine = ++turn;
    changed();
    void mayPlay().then((may) => {
      if (mine !== turn) return;
      isAsking = false;
      if (!may) {
        status = "paused";
        return changed();
      }
      wake();
      if (isLoaded && !isBroken) return engine.play();
      isLoaded = true;
      isBroken = false;
      engine.load(pointAt(knownMs), { rate, volume });
    });
  };
  const pause = () => {
    if (!isActive()) return;
    know(positionMs());
    turn++;
    isAsking = false;
    status = "paused";
    if (isLoaded) engine.pause();
    keep();
    changed();
  };
  const stop = () => {
    pause();
    if (isLoaded) engine.stop();
    isLoaded = false;
    isBroken = false;
    sleep = null;
    volume = 1;
    changed();
  };
  const goToChapter = (chapter: number) => {
    if (chapters[chapter]) jumpTo(startOf(chapter));
  };

  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    play,
    pause,
    toggle: () => (isActive() ? pause() : play()),
    stop,
    skip: (seconds) => jumpTo(positionMs() + seconds * 1000),
    seek: (positionS) => {
      const chapter = chapterAt(positionMs());
      jumpTo(Math.min(startOf(chapter) + positionS * 1000, endOf(chapter)));
    },
    goToChapter,
    nextChapter: () => goToChapter(chapterAt(positionMs()) + 1),
    previousChapter: () => {
      const at = positionMs();
      const chapter = chapterAt(at);
      jumpTo(startOf(at - startOf(chapter) > PREVIOUS_RESTART_S * 1000 ? chapter : chapter - 1));
    },
    setRate: (chosen) => {
      know(positionMs());
      rate = chosen;
      keepRate(rate);
      if (isLoaded && !isBroken) engine.setRate(rate);
      changed();
    },
    setSleep: (chosen) => {
      sleep = chosen && chosen !== "chapter" ? { endsAt: now() + chosen.minutes * 60_000 } : chosen;
      sleepMs = endOf(chapterAt(positionMs()));
      fade();
      changed();
    },
    close: () => {
      listeners.clear();
      stop();
      unlisten();
    },
  };
};
