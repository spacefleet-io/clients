/**
 * LIB-LANG-03 / ACCT-PROF-03: what every screen shows for a library title. The synced settings hold the film's
 * per-language sets (`title_sets_v2:<id>`), the user's edit (`title_edit_v2:<id>`) and the account-wide option
 * (`title_language_v2`); the shown title and pictures are picked from them at draw time with the ACCOUNT language,
 * never the screen language of this device. The media row is not touched.
 */
import { readProfileSettingsRow, scopedProfileSettingsKey, type ProfileSettings } from "@space/shared/profileSettings";
import { viewingScopeFor } from "@space/shared/profileViewing";
import type { OriginalWork, TitleArt, TitleLanguage } from "@space/shared/titleLanguage";
import {
  accountTitleLanguage,
  parseTitleEdit,
  parseTitleSets,
  serializeTitleEdit,
  pickTitleArt,
  TITLE_LANGUAGE_SETTING_KEY,
  titleEditKey,
  titleSetsKey,
  type TitleEdit,
  type TitleSets,
} from "@space/shared/titleSets";

export type SettingsLookup = Readonly<Record<string, { value: string } | undefined>>;

export const titleSetsOf = (settings: SettingsLookup, mediaId: string): TitleSets | null =>
  parseTitleSets(settings[titleSetsKey(mediaId)]?.value);

export const titleEditOf = (settings: SettingsLookup, mediaId: string): TitleEdit | null =>
  parseTitleEdit(settings[titleEditKey(mediaId)]?.value);

/** One profile's settings row (`profile_settings_v1`, main profile unprefixed), read from the library's settings. */
export const profileSettingsOf = (
  getRow: (key: string) => { value: string; updatedAt: string } | null | undefined,
  profile: { id: string; isMain: boolean }
): ProfileSettings | null => {
  const row = getRow(scopedProfileSettingsKey(viewingScopeFor(profile)));
  return row ? readProfileSettingsRow(row.value, row.updatedAt) : null;
};

/** The account's option: `title_language_v2`, else the main profile's answer from before it was account-wide. */
export const accountTitleOptionOf = (
  settings: SettingsLookup,
  mainProfileSettings: { titleLanguage?: unknown } | null | undefined
): TitleLanguage => accountTitleLanguage(settings[TITLE_LANGUAGE_SETTING_KEY]?.value, mainProfileSettings);

/** `item` with the title, poster and backdrop to show (the same object when nothing applies). */
export const displayedTitleArt = <T extends TitleArt & OriginalWork & { id: string }>(
  item: T,
  settings: SettingsLookup,
  titleLanguage: TitleLanguage,
  accountLanguage: string
): T =>
  pickTitleArt(item, {
    sets: titleSetsOf(settings, item.id),
    edit: titleEditOf(settings, item.id),
    titleLanguage,
    accountLanguage,
  });

export type TitleArtFields = { title: string; posterPath: string | null; backdropPath: string | null };

/**
 * What the user changed in the edit form, against the values the form showed (the picked ones). Only changed
 * fields are returned; the record written to `title_edit_v2:<id>` is the stored edit with those fields replaced, so a
 * part of an earlier edit the user left alone is kept (the other parts stay null and keep following the sets).
 * `record` is null when the form left all three alone, so no edit is written.
 */
export const titleEditChange = (
  shown: TitleArtFields,
  next: TitleArtFields,
  updatedAt: string,
  stored: TitleEdit | null
): { title: string | null; posterPath: string | null; backdropPath: string | null; record: string | null } => {
  const title = next.title.trim() && next.title.trim() !== shown.title ? next.title.trim() : null;
  const posterPath = next.posterPath && next.posterPath !== shown.posterPath ? next.posterPath : null;
  const backdropPath = next.backdropPath && next.backdropPath !== shown.backdropPath ? next.backdropPath : null;
  const record =
    title === null && posterPath === null && backdropPath === null
      ? null
      : serializeTitleEdit({
          title: title ?? stored?.title ?? null,
          posterPath: posterPath ?? stored?.posterPath ?? null,
          backdropPath: backdropPath ?? stored?.backdropPath ?? null,
          updatedAt,
          confirmed: title !== null ? true : stored?.confirmed,
        });
  return { title, posterPath, backdropPath, record };
};
