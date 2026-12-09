/**
 * The synced settings the titles are drawn from (ACCT-PROF-03, LIB-LANG-03): each film's per-language title sets
 * (`title_sets_v2:<id>`) and the user's edit of it (`title_edit_v2:<id>`). Library-wide `setting.set` rows, never
 * profile-prefixed. The account-wide option (`title_language_v2`) is `accountTitleLanguage.ts`'s. Pure, so the store
 * and the database read share one shape and tests need no native module.
 */
import {
  TITLE_EDIT_KEY_PREFIX,
  TITLE_SETS_KEY_PREFIX,
  isTitleEditKey,
  isTitleSetsKey,
  mediaIdOfTitleKey,
  parseTitleEdit,
  parseTitleSets,
  type TitleEdit,
  type TitleSets,
} from "@space/shared/titleSets";

/** Every film's title sets and edits of the open library, read together, by media id. */
export type LibraryTitleSettings = {
  sets: ReadonlyMap<string, TitleSets>;
  edits: ReadonlyMap<string, TitleEdit>;
};

export const EMPTY_TITLE_SETTINGS: LibraryTitleSettings = { sets: new Map(), edits: new Map() };

/** The one query `readTitleSettings` runs: `_` is a LIKE wildcard, so the rows are filtered again by prefix after it. */
export const TITLE_SETTINGS_QUERY = "SELECT key, value FROM app_settings WHERE key LIKE ? OR key LIKE ?;";
export const TITLE_SETTINGS_QUERY_ARGS = [`${TITLE_SETS_KEY_PREFIX}%`, `${TITLE_EDIT_KEY_PREFIX}%`];

/** Parses the rows of {@link TITLE_SETTINGS_QUERY}; a cleared (`""`) or unreadable row is skipped. */
export const titleSettingsFromRows = (rows: ReadonlyArray<{ key: string; value: string | null }>): LibraryTitleSettings => {
  const sets = new Map<string, TitleSets>();
  const edits = new Map<string, TitleEdit>();
  for (const row of rows) {
    const mediaId = mediaIdOfTitleKey(row.key);
    if (!mediaId) continue;
    if (isTitleSetsKey(row.key)) {
      const parsed = parseTitleSets(row.value);
      if (parsed) sets.set(mediaId, parsed);
    } else if (isTitleEditKey(row.key)) {
      const parsed = parseTitleEdit(row.value);
      if (parsed) edits.set(mediaId, parsed);
    }
  }
  return { sets, edits };
};
