import { artworkStorageKey } from "@space/library-db-definition/mediaDetails";
import { isTitleVariantsKey, parseTitleVariants } from "@space/shared/titleLanguage";
import { isTitleEditKey, isTitleSetsKey, parseTitleEdit, parseTitleSets } from "@space/shared/titleSets";

/** Setting keys whose values can hold stored picture references (LIB-LANG-03). */
export const isTitleArtworkSettingKey = (key: string): boolean =>
  isTitleSetsKey(key) || isTitleEditKey(key) || isTitleVariantsKey(key);

/**
 * LIB-LANG-03: the storage keys a title setting points at, for the leftover clean-up and the superseded-copy delete.
 * A title set holds a copied poster and backdrop per language, a user edit holds the pictures the user picked, and an
 * old `title_variants_v1:` note (until a device clears it) holds the original-language pair. Catalogue paths and
 * cleared (`""`) or unreadable values name nothing.
 */
export const artworkKeysOfTitleSetting = (key: string, value: string | null | undefined): string[] => {
  const paths: (string | null)[] = [];
  if (isTitleSetsKey(key)) {
    for (const set of Object.values(parseTitleSets(value)?.sets ?? {})) paths.push(set.posterPath, set.backdropPath);
  } else if (isTitleEditKey(key)) {
    const edit = parseTitleEdit(value);
    if (edit) paths.push(edit.posterPath, edit.backdropPath);
  } else if (isTitleVariantsKey(key)) {
    const original = parseTitleVariants(value)?.original;
    if (original) paths.push(original.posterPath, original.backdropPath);
  }
  const keys: string[] = [];
  for (const path of paths) {
    const storageKey = artworkStorageKey(path);
    if (storageKey) keys.push(storageKey);
  }
  return keys;
};
