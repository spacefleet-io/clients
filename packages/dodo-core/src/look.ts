/** How the text of a book looks (DODO-READ-06): one choice per profile, for all its books on every device. */
import { READING_FONTS, READING_MARGINS, READING_PAGES, type ReadingLook, type ReadingLookRow } from "@space/dodo-library-db-definition";

export { READING_FONTS, READING_MARGINS, READING_PAGES, type ReadingLook };

/** In percent of the size the book asks for. */
export const TEXT_SIZE = { min: 70, max: 200, step: 10 } as const;
/** Null is the book's own. */
export const LINE_SPACINGS = [
  { name: "book", value: null },
  { name: "tight", value: 1.3 },
  { name: "medium", value: 1.6 },
  { name: "loose", value: 1.9 },
] as const;

export const DEFAULT_READING_LOOK: ReadingLook = { font: "book", textSize: 100, lineSpacing: null, margins: "normal", page: "light" };

/** The look in `value`, whatever wrote it: a field that is missing or unknown to this build takes its default. */
export const readingLookOf = (value: unknown): ReadingLook => {
  const { font, textSize, lineSpacing, margins, page } = (value ?? {}) as Partial<Record<keyof ReadingLook, unknown>>;
  return {
    font: READING_FONTS.find((known) => known === font) ?? DEFAULT_READING_LOOK.font,
    textSize:
      typeof textSize === "number" && textSize >= TEXT_SIZE.min && textSize <= TEXT_SIZE.max ? Math.round(textSize) : DEFAULT_READING_LOOK.textSize,
    lineSpacing: LINE_SPACINGS.find(({ value }) => value === lineSpacing)?.value ?? null,
    margins: READING_MARGINS.find((known) => known === margins) ?? DEFAULT_READING_LOOK.margins,
    page: READING_PAGES.find((known) => known === page) ?? DEFAULT_READING_LOOK.page,
  };
};

export const sameLook = (a: ReadingLook, b: ReadingLook) =>
  a.font === b.font && a.textSize === b.textSize && a.lineSpacing === b.lineSpacing && a.margins === b.margins && a.page === b.page;

/** Every look, one row each, for `readingLookRowOf`. */
export const READING_LOOKS_SQL =
  "SELECT profile_id AS profileId, font, text_size AS textSize, line_spacing AS lineSpacing, margins, page FROM reading_looks";
export type ReadingLookSqlRow = { profileId: string } & Record<keyof ReadingLook, unknown>;

export const readingLookRowOf = (row: ReadingLookSqlRow): ReadingLookRow => ({ profileId: row.profileId, ...readingLookOf(row) });
