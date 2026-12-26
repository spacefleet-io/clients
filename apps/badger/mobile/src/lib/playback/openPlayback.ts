/**
 * Whether a player or cast screen is open, streaming or playing a download, paused or not. Background work that costs
 * network or disk (the check for new episodes, LIB-SHOW-01) waits until none is.
 */
let open = 0;

export const isPlaybackOpen = () => open > 0;

/** Marks a playback open for the life of a screen: `useEffect(notePlaybackOpen, [])`. */
export const notePlaybackOpen = (): (() => void) => {
  open += 1;
  let closed = false;
  return () => {
    if (!closed) open -= 1;
    closed = true;
  };
};
