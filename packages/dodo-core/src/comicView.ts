/** How a profile reads a series of comics, or a comic without one (DODO-LIB-07): only what it chose. */
import { COMIC_DIRECTIONS, COMIC_LAYOUTS, type BookKind, type ComicView } from "@space/dodo-library-db-definition";

export { COMIC_DIRECTIONS, COMIC_LAYOUTS, type ComicView };

/** What a choice holds for: every book of a series that is shown under one type. `ownerId` is the series, or the book without one. */
export type ComicShelf = { ownerId: string; kind: BookKind };
export type ComicViewRow = { profileId: string } & ComicShelf & Partial<ComicView>;

/** The choices in `value`, whatever wrote it: one that is missing or unknown to this build was not made. */
export const comicViewOf = (value: unknown): Partial<ComicView> => {
  const { direction, layout } = (value ?? {}) as Partial<Record<keyof ComicView, unknown>>;
  const knownDirection = COMIC_DIRECTIONS.find((known) => known === direction);
  const knownLayout = COMIC_LAYOUTS.find((known) => known === layout);
  return { ...(knownDirection && { direction: knownDirection }), ...(knownLayout && { layout: knownLayout }) };
};

/** Every choice, one row each, for `comicViewRowOf`. */
export const COMIC_VIEWS_SQL = "SELECT profile_id AS profileId, owner_id AS ownerId, kind, direction, layout FROM comic_views";
export type ComicViewSqlRow = { profileId: string } & ComicShelf & Record<keyof ComicView, string | null>;

export const comicViewRowOf = (row: ComicViewSqlRow): ComicViewRow => ({ profileId: row.profileId, ownerId: row.ownerId, kind: row.kind, ...comicViewOf(row) });
