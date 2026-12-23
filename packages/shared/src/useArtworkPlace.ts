import { useEffect, useRef, type RefObject } from "react";
import type { ArtworkPlace, ArtworkQueue } from "./artworkQueue";

/**
 * Tells the cover queue where a tile stands for as long as it shows `key`; put the returned ref on the tile's box.
 * Call it before the hook that reads the picture, so the place is known when the download is asked for. A null `key`
 * (no picture, or a backdrop) tells it nothing: such a picture never waits.
 */
export const useArtworkPlace = <Box>(queue: ArtworkQueue, key: string | null, placeOf: (box: Box | null) => ArtworkPlace): RefObject<Box | null> => {
  const box = useRef<Box | null>(null);
  useEffect(() => (key ? queue.watch(key, () => placeOf(box.current)) : undefined), [queue, key, placeOf]);
  return box;
};
