/** STOR-BW-10: a notice about busy servers asks for the upgrade window here; `PlaybackSaturationHost` opens it. */

/** Settings, on the plans. */
export const PLANS_PATH = "/settings?section=account";

/** The quality playback is held to while the servers are busy. */
export type TrafficCap = "480p" | "1080p";

const listeners = new Set<(cap: TrafficCap) => void>();

export const askTrafficOffer = (cap: TrafficCap) => {
  for (const listener of listeners) listener(cap);
};

/** Returns the unsubscribe. */
export const onTrafficOffer = (listener: (cap: TrafficCap) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
