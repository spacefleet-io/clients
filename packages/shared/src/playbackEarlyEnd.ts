// Playback that stopped before the end of the media (PLAY-END-01).
//
// Every Badger player logs one error when playback stops well before the end and the player gave up; with error
// reports on, that error line is the Bugsink report (REL-LOG-06). The fields are fixed words and buckets only: the
// report's fingerprint is the scrubbed line, so exact seconds would make one problem a new issue (and a new alert,
// REL-LOG-12) on every episode, and a title or id must never be in it.

/** Stopping further than this from the end is early. */
export const EARLY_END_MIN_GAP_SEC = 5;
/** Without a credits marker, the last this-many seconds are the end zone: stopping there is a normal end. */
export const END_ZONE_SEC = 15;
/** The `event` field of the error line. */
export const EARLY_END_EVENT = "playback-ended-early";
/** The error's message: fixed, so every early end of one cause is one report. */
export const EARLY_END_MESSAGE = "playback ended early";

export type MissingBucket = "5-30s" | "30s-2m" | "2-10m" | "10m+";
export type PositionBucket = "0-25%" | "25-50%" | "50-75%" | "75-100%";
export type CacheAheadBucket = "0-2s" | "2-10s" | "10-60s" | "60s+";

export type EarlyEndInput = {
  /** Last position the player trusted as the playhead before it stopped; null when none was seen. */
  position: number | null;
  duration: number;
  creditsStart: number | null;
};

/** True when playback stopped well before the end and before the credits / end zone (a skip there is the user's). */
export const isEarlyEnd = ({ position, duration, creditsStart }: EarlyEndInput): boolean => {
  if (position === null || !Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return false;
  if (duration - position <= EARLY_END_MIN_GAP_SEC) return false;
  return position < Math.min(creditsStart ?? Number.POSITIVE_INFINITY, duration - END_ZONE_SEC);
};

export const missingSecondsBucket = (seconds: number): MissingBucket =>
  seconds < 30 ? "5-30s" : seconds < 120 ? "30s-2m" : seconds < 600 ? "2-10m" : "10m+";

/** Seconds of media the player had buffered ahead when it stopped; null when the player did not say. */
export const cacheAheadBucket = (seconds: unknown): CacheAheadBucket | null =>
  typeof seconds !== "number" || !Number.isFinite(seconds) ? null : seconds < 2 ? "0-2s" : seconds < 10 ? "2-10s" : seconds < 60 ? "10-60s" : "60s+";

export const positionBucket = (position: number, duration: number): PositionBucket => {
  const ratio = duration > 0 ? position / duration : 0;
  return ratio < 0.25 ? "0-25%" : ratio < 0.5 ? "25-50%" : ratio < 0.75 ? "50-75%" : "75-100%";
};

export type EarlyEndFields<Cause extends string = string> = {
  event: typeof EARLY_END_EVENT;
  cause: Cause;
  missing: MissingBucket;
  at: PositionBucket;
  /** Recoveries the player tried before giving up (0 when it has none). */
  retries: number;
};

/** One early-end report per playback: create (or `reset`) per media or episode. */
export class EarlyEndOnce {
  private reported = false;

  /** The fields to log when this is the playback's first early end; null otherwise (normal end, already reported). */
  report<Cause extends string>(input: EarlyEndInput & { cause: Cause; retries: number }): EarlyEndFields<Cause> | null {
    if (this.reported || !isEarlyEnd(input)) return null;
    this.reported = true;
    const position = input.position as number;
    return {
      event: EARLY_END_EVENT,
      cause: input.cause,
      missing: missingSecondsBucket(input.duration - position),
      at: positionBucket(position, input.duration),
      retries: input.retries,
    };
  }

  reset() {
    this.reported = false;
  }
}
