import { scopeLogger } from "@space/mobile-shell/logger";
import { ARTWORK_DOWNLOADS_NATIVE, createArtworkQueue } from "@space/shared/artworkQueue";

const log = scopeLogger("artwork");

/** The app's one cover queue, phone and TV: which library picture is downloaded next (UX-WAIT-07). */
export const artworkQueue = createArtworkQueue({
  limit: ARTWORK_DOWNLOADS_NATIVE,
  log: (event, detail) => log.info(event, detail),
});
