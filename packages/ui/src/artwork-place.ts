import { artworkPlaceIn, type ArtworkPlace } from "@space/shared/artworkQueue";

/** Put on the element that scrolls a row of covers sideways, so the covers it hides are downloaded last. */
export const ARTWORK_ROW = { "data-artwork-row": "" } as const;

/** Where a tile stands on the page right now, for the cover queue. */
export const artworkPlaceOnPage = (box: HTMLElement | null): ArtworkPlace => {
  const view = { width: window.innerWidth, height: window.innerHeight };
  const row = box?.closest("[data-artwork-row]")?.getBoundingClientRect();
  return artworkPlaceIn(box?.getBoundingClientRect(), view, row);
};
