/**
 * The last pause value the app sent to mpv. `applied` turns true once mpv
 * reported that value back: from then on a different pause state came from
 * mpv's own controls (OSC, a click on the picture, Space), not from mpv
 * ignoring the app.
 */
export type SentPause = { value: boolean; at: number; applied?: boolean };

export const markSentPauseSeen = (sent: SentPause | null, paused: unknown): SentPause | null =>
  sent && !sent.applied && paused === sent.value ? { ...sent, applied: true } : sent;

/** How long after the app sent pause:true a pause report is that send's echo. */
const APP_PAUSE_ECHO_MS = 3_000;

/**
 * mpv went from playing to paused and the app did not just ask for it: the
 * user paused in mpv (OSC button, click on the picture, Space). A paused
 * launch (no "playing" seen before) is not a user pause, and neither is the
 * pause mpv makes itself at the end of the file (`--keep-open=yes` pauses
 * there, with `eof-reached` true): counted as the user's, it left a
 * premature-EOF recovery (issue #25 P6) seeked back but paused.
 */
export const isUserPause = ({
  previous,
  next,
  eof,
  lastSentPause,
  now,
}: {
  previous: boolean | null;
  next: unknown;
  eof?: unknown;
  lastSentPause: SentPause | null;
  now: number;
}) =>
  previous === false &&
  next === true &&
  eof !== true &&
  !(lastSentPause?.value === true && now - lastSentPause.at < APP_PAUSE_ECHO_MS);

/**
 * mpv's pause reports, one mpv process at a time: `note` records a report and
 * returns the one before it (`previous` for `isUserPause`). A new process has
 * reported nothing yet, so `processGone` forgets the last one: otherwise a
 * relaunch (mpv starts with `--pause`) after mpv exited while playing reads as
 * playing→paused, a user pause that blocks the launch's automatic play.
 */
export const createMpvPauseReports = () => {
  let last: boolean | null = null;
  return {
    note(next: unknown): boolean | null {
      const previous = last;
      if (typeof next === "boolean") last = next;
      return previous;
    },
    processGone() {
      last = null;
    },
  };
};

/**
 * MPV-PAUSE-01: an automatic play (deferred launch, backdrop->stream handoff,
 * resume-from-position seek, poll retry) may run only when no user pause came
 * at or after the latest explicit play request.
 */
export const autoPlayAllowed = ({
  playRequestedAt,
  userPausedAt,
}: {
  playRequestedAt: number;
  userPausedAt: number | null;
}) => userPausedAt === null || userPausedAt < playRequestedAt;

/**
 * MPV-PAUSE-01 + ACCT-STREAM-08: the app's own start on a live mpv (`startFrom`: detail page Play, Start over) is a
 * play request like the player's play button. After a user pause gave the stream place back, it asks for the place
 * first and only then sends play; Cancel at the limit keeps mpv paused. Sending play first (desktop-e2e run 79737) let
 * the status poll read the app's play as play pressed in mpv itself: it paused mpv to ask, and its play after the
 * answer undid the user's click on the picture made meanwhile.
 */
export const startPlayAfterStreamSlot = async ({
  autoplay,
  resumeStreamSlot,
  sendPause,
}: {
  autoplay: boolean;
  resumeStreamSlot: () => Promise<"play" | "cancel">;
  sendPause: (paused: boolean) => Promise<unknown>;
}): Promise<"play" | "paused" | "cancel"> => {
  if (!autoplay) {
    await sendPause(true);
    return "paused";
  }
  if ((await resumeStreamSlot()) === "cancel") {
    await sendPause(true);
    return "cancel";
  }
  await sendPause(false);
  return "play";
};

/**
 * MPV-PAUSE-01 + ACCT-STREAM-08: play pressed in mpv itself (Space, OSC, media keys) after a user pause that gave the
 * stream place back. mpv already plays, so the app pauses it, asks for the place, then plays on. mpv's own play / pause
 * control stays live meanwhile, and it toggles the app's pause: a press made to pause again turned mpv back to playing,
 * and the app's play after the answer kept it so (desktop-e2e run 104244). A press made while the ask is under way
 * takes that play back, as on the phones (`userPause` in `@space/stream-slots`): mpv ends up paused. The next press
 * asks for play again, and so on; mpv stays paused until the answer either way.
 */
export const createStreamAskAfterMpvPlay = ({
  readPause,
  sendPause,
  appPlayed,
  lastUserPauseAt,
  resumeStreamSlot,
}: {
  /** mpv's live `pause`; anything but a boolean = no answer. */
  readPause: () => Promise<unknown>;
  /** True once mpv confirmed the value. */
  sendPause: (paused: boolean) => Promise<boolean>;
  /** The app's last pause command was a play (its own play button pressed while the ask is under way). */
  appPlayed: () => boolean;
  /** When the user last paused with the app's own controls. */
  lastUserPauseAt: () => number | null;
  resumeStreamSlot: () => Promise<"play" | "cancel">;
}) => {
  type Ask = { held: boolean; userPaused: boolean; checking: Promise<void> | null };
  let ask: Ask | null = null;

  // mpv plays although it confirmed the app's pause and the app sent no play since: the user pressed play / pause.
  const checkForPress = async (current: Ask) => {
    if (!current.held || (await readPause()) !== false || appPlayed()) return;
    current.userPaused = !current.userPaused;
    current.held = await sendPause(true);
  };

  return {
    asking: () => ask !== null,
    /** mpv reported going from paused to playing while the ask is under way (the question at the limit can stay long). */
    mpvPlayed: async () => {
      const current = ask;
      // One check at a time: two reads of the same press would count it twice.
      if (!current || current.checking) return;
      current.checking = checkForPress(current);
      await current.checking;
      current.checking = null;
    },
    run: async (): Promise<"play" | "cancel" | "user-paused"> => {
      const current: Ask = { held: false, userPaused: false, checking: null };
      const pausedAtBefore = lastUserPauseAt();
      ask = current;
      try {
        // Paused again before the app noticed the play: nothing to ask for.
        if ((await readPause()) === true) return "user-paused";
        current.held = await sendPause(true);
        const answer = await resumeStreamSlot();
        await current.checking;
        current.checking = checkForPress(current);
        await current.checking;
        if (answer === "cancel") return "cancel";
        if (current.userPaused || lastUserPauseAt() !== pausedAtBefore) return "user-paused";
        await sendPause(false);
        return "play";
      } finally {
        ask = null;
      }
    },
  };
};

export const shouldForceResumeExternalPlayback = ({
  paused,
  pausedForCache,
  eof,
  userPaused,
  blockAutoPlay,
  externalActive,
  now,
  lastAttemptAt,
  lastSentPause,
}: {
  paused: unknown;
  pausedForCache: unknown;
  eof: unknown;
  userPaused: boolean;
  blockAutoPlay: boolean;
  externalActive: boolean;
  now: number;
  lastAttemptAt: number;
  lastSentPause: SentPause | null;
}) => {
  if (!externalActive) return false;
  if (paused !== true) return false;
  if (pausedForCache === true) return false;
  if (eof === true) return false;
  if (userPaused) return false;
  if (blockAutoPlay) return false;
  // Only retry if we recently asked mpv to play and it's still paused.
  // Pause-true (we asked it to pause) or null (no recent send) or stale
  // (>5s old) means the OSC/user paused and we must respect that.
  if (!lastSentPause || lastSentPause.value !== false) return false;
  // mpv already played after our pause:false: this pause is the user's (OSC
  // button, click on the picture, Space), not mpv ignoring us.
  if (lastSentPause.applied) return false;
  if (now - lastSentPause.at > 5_000) return false;
  return now - lastAttemptAt >= 1000;
};
