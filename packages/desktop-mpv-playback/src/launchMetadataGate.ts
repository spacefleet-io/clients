/**
 * Holds the late subtitle fill back until sf.lua has the launch payload it extends (PLAY-TRACK-07 interim).
 *
 * sf.lua's `start-file` wipes its pending list, and a later launch send would overwrite a list the fill already
 * re-sent. So the gate opens on delivery, not on a send attempt: a payload sent before mpv's socket is up reaches
 * nobody, and opening then lost every late subtitle, because the next successful send carries the launch list again.
 */
export type LaunchMetadataGate<P extends object> = {
  /** Closes the gate for a launch payload. The promise resolves once that payload's subtitle list reached sf.lua. */
  arm: (payload: P) => Promise<void>;
  /** Reports one send of `payload`. True when this send opened the gate. */
  sent: (payload: P, subtitlesDelivered: boolean) => boolean;
};

export const createLaunchMetadataGate = <P extends object>(): LaunchMetadataGate<P> => {
  let pending: { payload: P; open: () => void } | null = null;
  return {
    arm: (payload) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      pending = { payload, open: resolve };
      return promise;
    },
    sent: (payload, subtitlesDelivered) => {
      if (!subtitlesDelivered || pending?.payload !== payload) return false;
      pending.open();
      pending = null;
      return true;
    },
  };
};
