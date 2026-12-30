/**
 * What Dodo's player shows and answers to (DODO-LISTEN-01), whether the book speaks through a recording or through a
 * voice of the device: the two share one screen, and later one place in the book.
 */

export const LISTEN_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** The sleep timer fades the sound out over its last seconds. */
const FADE_S = 30;
const FAINTEST = 0.15;
/** How far before the end of the timer the next listen resumes, in seconds of listening. */
export const SLEEP_REWIND_S = 30;
/** "Previous chapter" goes back to the start of the chapter itself once this much of it was heard. */
export const PREVIOUS_RESTART_S = 3;

export type SleepTimer = { endsAt: number } | "chapter";
/** The sound that is left when the sleep timer still has this long to go. */
export const sleepVolume = (leftS: number): number => Math.min(1, Math.max(FAINTEST, leftS / FADE_S));

export type PlayerState<Status extends string> = {
  status: Status;
  rate: number;
  /** Their titles, empty when the book has a single one. */
  chapters: string[];
  chapter: number | null;
  /** In the chapter, or in the whole book without chapters, at normal speed. */
  positionS: number;
  durationS: number;
  hasNextChapter: boolean;
  sleep: SleepTimer | null;
};

export type Player<State> = {
  state: () => State;
  subscribe: (changed: () => void) => () => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  /** Leaves the player; the profile's place stays where the listening ended. */
  stop: () => void;
  /** By seconds at normal speed. */
  skip: (seconds: number) => void;
  /** To a place in the chapter. */
  seek: (positionS: number) => void;
  goToChapter: (chapter: number) => void;
  nextChapter: () => void;
  /** Its start first, when it is under way. */
  previousChapter: () => void;
  setRate: (rate: number) => void;
  setSleep: (sleep: { minutes: number } | "chapter" | null) => void;
  /** The book is closed. */
  close: () => void;
};
