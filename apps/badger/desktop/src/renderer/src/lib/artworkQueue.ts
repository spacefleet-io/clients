import { createArtworkQueue } from "@space/shared/artworkQueue";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "artwork" });

/** The window's one cover queue: which library picture is downloaded next (UX-WAIT-07). */
export const artworkQueue = createArtworkQueue({ log: (event, detail) => log.info(detail, event) });
