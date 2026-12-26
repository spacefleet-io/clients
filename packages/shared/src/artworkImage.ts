/**
 * The three looks of a poster, still or face tile while its picture comes in (UX-WAIT-03), shared by the web and
 * desktop tile (`@space/ui/artwork-image`) and the phone and TV tile (`@space/mobile-shell/artwork-image`):
 *
 * - `loading`: the placeholder with a small spinner, while the picture is being fetched or drawn;
 * - `loaded`: the picture, faded in;
 * - `failed`: a deliberate fallback (an icon and the title), when there is no picture, it would not load, or the
 *   fetch took longer than `ARTWORK_LOAD_TIMEOUT_MS`.
 *
 * A tile that already shows a picture keeps it while its replacement comes (UX-WAIT-08): the new one is drawn under the
 * old and takes its place once drawn, and a download that fails changes nothing on screen.
 *
 * Each app's artwork hook says where the picture stands (`ArtworkSource`); the tile feeds that and its image view's
 * load and error events through `artworkReducer`. Pure, so every app runs the same transitions.
 */

/** What an app's artwork hook knows about a tile's picture. */
export type ArtworkSource =
  /** Being fetched (read from the device, downloaded, decrypted) or still to be copied into the user's storage. */
  | { kind: "pending" }
  /** Ready to draw at `url` (a file, blob or data address on this device). */
  | { kind: "url"; url: string }
  /** The title has no picture: one on screen goes. */
  | { kind: "none" }
  /** The read failed and is tried again (UX-WAIT-05): one on screen stays. */
  | { kind: "failed" };

export type ArtworkPhase = "loading" | "loaded" | "failed";

export type ArtworkState = {
  /** `loaded` exactly while there is a picture on screen (`shown`). */
  phase: ArtworkPhase;
  /** The picture on screen, or null while none has been drawn. */
  shown: string | null;
  /** The picture the image view is drawing to take its place, not visible yet, or null. */
  next: string | null;
};

export type ArtworkEvent =
  /** The hook's answer changed. `replaced`: it is for another picture reference than before. */
  | { type: "source"; source: ArtworkSource; replaced?: boolean }
  /** The image view finished drawing `url`. */
  | { type: "load"; url: string }
  /** The image view could not draw `url`. */
  | { type: "error"; url: string }
  /** `ARTWORK_LOAD_TIMEOUT_MS` passed while the picture was still being fetched. */
  | { type: "timeout" };

/**
 * How long a tile waits for its picture to be fetched before it shows the fallback. The pictures are the user's own
 * copies, read from the device or from storage and decrypted: a cache hit is instant and a download takes a few
 * seconds, so a wait past this is a stall, and the title reads better than a spinner that never ends.
 */
export const ARTWORK_LOAD_TIMEOUT_MS = 15_000;

/**
 * How long the spinner waits before it shows: a picture already on the device draws within a frame or two, and a
 * spinner flashing on every tile while scrolling would read as the app working when it is not (UX-WAIT-01).
 */
export const ARTWORK_SPINNER_DELAY_MS = 150;

/** The look a tile starts in for `source`. */
export const artworkStateFor = (source: ArtworkSource): ArtworkState => ({
  phase: source.kind === "none" || source.kind === "failed" ? "failed" : "loading",
  shown: null,
  next: source.kind === "url" ? source.url : null,
});

/** `state` with these values; the same object when nothing changes, so the tile does not render again. */
const withState = (state: ArtworkState, phase: ArtworkPhase, shown: string | null, next: string | null): ArtworkState =>
  state.phase === phase && state.shown === shown && state.next === next ? state : { phase, shown, next };

/**
 * The next look. A picture on screen leaves only for its drawn replacement, or because the title has no picture any
 * more. One that arrives after the tile gave up still fades in over the fallback (no spinner again); load and error
 * events of a picture the tile no longer draws are ignored.
 */
export const artworkReducer = (state: ArtworkState, event: ArtworkEvent): ArtworkState => {
  const { phase, shown, next } = state;
  switch (event.type) {
    case "source": {
      const { source } = event;
      if (source.kind === "none") return withState(state, "failed", null, null);
      if (shown === null) {
        // Another reference starts over; the same one keeps a fallback already shown rather than spinning again.
        const fresh = artworkStateFor(source);
        return withState(state, phase === "failed" && !event.replaced ? "failed" : fresh.phase, null, fresh.next);
      }
      return withState(state, "loaded", shown, source.kind === "url" && source.url !== shown ? source.url : null);
    }
    case "load":
      return event.url === next ? withState(state, "loaded", next, null) : state;
    case "error":
      if (event.url === next) return withState(state, shown === null ? "failed" : "loaded", shown, null);
      // The system dropped the picture on screen and its file is gone: its replacement, if one is coming, is awaited.
      return event.url === shown ? withState(state, next === null ? "failed" : "loading", null, next) : state;
    case "timeout":
      return artworkAwaitsSource(state) ? withState(state, "failed", null, null) : state;
  }
};

/**
 * Whether the tile should run the timeout clock now. Only a fetch that has not answered times out: a picture on the
 * device already has its address and draws (or errors) on its own, and an off-screen web tile may hold its decode until
 * it is scrolled to.
 */
export const artworkAwaitsSource = (state: ArtworkState): boolean => state.phase === "loading" && state.next === null;

/**
 * The pictures a tile draws, bottom to top: the replacement goes under the one on screen, so taking that one away
 * uncovers a picture already drawn. Render each keyed by its address, or the swap would draw the new one again.
 */
export const artworkLayers = ({ shown, next }: ArtworkState): string[] => [next, shown].filter((url) => url !== null);
