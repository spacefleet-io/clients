import { createParrotChunkReads } from "@space/parrot-core";

/**
 * The stored chunks the phone's player may read (PAR-LYR-07, PAR-FMT-01): every queued song holds the chunks its queue
 * entry was registered with, and converting a song stored whole removes its old chunks only once none of them is held
 * (or defers it to a later pass), so a queued song never loses its chunks under the player.
 */
export const phoneChunkReads = createParrotChunkReads();
