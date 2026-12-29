/**
 * ACCT-PROF-03 / LIB-LANG-03 (Chris 2026-12-09): what a film is called is picked at draw time, never written back.
 *
 * Three synced, library-wide `setting.set` rows (never profile-prefixed; older apps store unknown keys and ignore
 * them, so no op-shape change):
 *   - `title_sets_v2:<media id>`  JSON `{v: 2, sets: {<lang>: {title, posterPath, backdropPath}}, fetchedAt}`: the
 *     catalogue's title, poster and backdrop per language. Facts, not choices: two devices write the same text.
 *   - `title_edit_v2:<media id>`  JSON `{v: 2, title, posterPath, backdropPath, updatedAt, confirmed?}`: the user's
 *     own edit; always wins. `""` clears it (restore from the catalogue). `confirmed: true` means the title was typed
 *     by the user, or checked against the catalogue's names in every app language; an edit without it may be a
 *     catalogue title kept by mistake, which `fillTitleSets` checks once.
 *   - `title_language_v2`         `"app"` | `"original"`: the account-wide "How should titles appear?" answer.
 * The media row is never rewritten for language: it stays what frozen and old apps show, and the fallback here.
 * Each device picks with the account language (server `users.ui_language`), never its own screen language, so the
 * phone, the desktop and the Apple TV agree.
 * Portable: no DOM, no node:*.
 */
import { normalizeMediaLanguageCode } from "./mediaLanguageDisplay";
import {
  DEFAULT_TITLE_LANGUAGE,
  isTitleLanguage,
  needsTitleFallback,
  originalSetLanguage,
  TITLE_FALLBACK_LANGUAGE,
  TITLE_LANGUAGE_ASKED_SINCE,
  titleVariantsKey,
  type OriginalWork,
  type TitleArt,
  type TitleLanguage,
} from "./titleLanguage";
import { textEditKey } from "./textEdit";

export const TITLE_LANGUAGE_SETTING_KEY = "title_language_v2";
export const TITLE_SETS_KEY_PREFIX = "title_sets_v2:";
export const TITLE_EDIT_KEY_PREFIX = "title_edit_v2:";

export const titleSetsKey = (mediaId: string) => `${TITLE_SETS_KEY_PREFIX}${mediaId}`;
export const titleEditKey = (mediaId: string) => `${TITLE_EDIT_KEY_PREFIX}${mediaId}`;
/** Every setting key that belongs to one title, the earlier `title_variants_v1:` note included. */
export const titleSettingKeys = (mediaId: string): [string, string, string, string] => [
  titleSetsKey(mediaId),
  titleEditKey(mediaId),
  titleVariantsKey(mediaId),
  textEditKey(mediaId),
];
export const isTitleSetsKey = (key: string) => key.startsWith(TITLE_SETS_KEY_PREFIX);
export const isTitleEditKey = (key: string) => key.startsWith(TITLE_EDIT_KEY_PREFIX);
export const mediaIdOfTitleKey = (key: string): string | null =>
  isTitleSetsKey(key)
    ? key.slice(TITLE_SETS_KEY_PREFIX.length)
    : isTitleEditKey(key)
      ? key.slice(TITLE_EDIT_KEY_PREFIX.length)
      : null;

export type TitleSets = { sets: Record<string, TitleArt>; fetchedAt: string };

export type TitleEdit = {
  title: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  updatedAt: string;
  confirmed?: true;
};

const textOrNull = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);

const languageKey = (language: string) => normalizeMediaLanguageCode(language.toLowerCase());

const readJson = (value: string | null | undefined): Record<string, unknown> | null => {
  if (!value) return null;
  try {
    const raw: unknown = JSON.parse(value);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const readArt = (value: unknown): TitleArt | null => {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const title = textOrNull(raw.title);
  if (!title) return null;
  return { title, posterPath: textOrNull(raw.posterPath), backdropPath: textOrNull(raw.backdropPath) };
};

export const serializeTitleSets = (record: TitleSets): string => {
  const sets: Record<string, TitleArt> = {};
  for (const language of Object.keys(record.sets).sort()) {
    const art = record.sets[language];
    sets[language] = { title: art.title, posterPath: art.posterPath, backdropPath: art.backdropPath };
  }
  return JSON.stringify({ v: 2, sets, fetchedAt: record.fetchedAt });
};

/** The stored sets, or null for a missing, cleared (`""`), unreadable or other-version value. */
export const parseTitleSets = (value: string | null | undefined): TitleSets | null => {
  const raw = readJson(value);
  if (!raw || raw.v !== 2 || !raw.sets || typeof raw.sets !== "object") return null;
  const sets: Record<string, TitleArt> = {};
  for (const [language, art] of Object.entries(raw.sets as Record<string, unknown>)) {
    const parsed = readArt(art);
    const key = languageKey(language);
    if (parsed && key !== "und") sets[key] = parsed;
  }
  return { sets, fetchedAt: typeof raw.fetchedAt === "string" ? raw.fetchedAt : "" };
};

export const withTitleSet = (record: TitleSets | null, language: string, art: TitleArt, fetchedAt: string): TitleSets => ({
  sets: { ...(record?.sets ?? {}), [languageKey(language)]: { ...art } },
  fetchedAt,
});

export const serializeTitleEdit = (edit: TitleEdit): string =>
  JSON.stringify({
    v: 2,
    title: edit.title,
    posterPath: edit.posterPath,
    backdropPath: edit.backdropPath,
    updatedAt: edit.updatedAt,
    ...(edit.confirmed ? { confirmed: true } : {}),
  });

/** The user's edit, or null for a missing, cleared (`""`), unreadable or empty value. */
export const parseTitleEdit = (value: string | null | undefined): TitleEdit | null => {
  const raw = readJson(value);
  if (!raw || raw.v !== 2) return null;
  const edit: TitleEdit = {
    title: textOrNull(raw.title),
    posterPath: textOrNull(raw.posterPath),
    backdropPath: textOrNull(raw.backdropPath),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    ...(raw.confirmed === true ? { confirmed: true } : {}),
  };
  return edit.title || edit.posterPath || edit.backdropPath ? edit : null;
};

/** A picture copied into the user's storage, not a catalog path still waiting for its copy (META-ART-01). */
export const isCopiedPicture = (path: string | null | undefined): path is string => !!path && !/^\/[^/]/.test(path);

/** The language of the set `pickTitleArt` starts from, or null when the row is shown. */
export const shownSetLanguage = (
  work: OriginalWork,
  record: TitleSets | null,
  titleLanguage: TitleLanguage,
  accountLanguage: string
): string | null => {
  const sets = record?.sets;
  if (!sets) return null;
  const account = languageKey(accountLanguage);
  if (titleLanguage === "original") {
    const original = originalSetLanguage(work, account);
    if (original && sets[original] && !needsTitleFallback(sets[original].title)) return original;
  }
  const own = sets[account];
  if (own && !needsTitleFallback(own.title)) return account;
  if (sets[TITLE_FALLBACK_LANGUAGE]) return TITLE_FALLBACK_LANGUAGE;
  return own ? account : null;
};

export type TitlePickInput = {
  sets: TitleSets | null;
  edit: TitleEdit | null;
  titleLanguage: TitleLanguage;
  accountLanguage: string;
};

/**
 * The title, poster and backdrop shown for `item`: the set the option and account language call for (a picture not
 * copied yet keeps the row's one), then the user's edit on top. Returns `item` itself when nothing applies.
 */
export const pickTitleArt = <T extends TitleArt & OriginalWork>(item: T, input: TitlePickInput): T => {
  const language = shownSetLanguage(item, input.sets, input.titleLanguage, input.accountLanguage);
  const set = language ? input.sets!.sets[language] : null;
  const edit = input.edit;
  if (!set && !edit) return item;
  const title = edit?.title ?? set?.title ?? item.title;
  const posterPath = edit?.posterPath ?? (isCopiedPicture(set?.posterPath) ? set!.posterPath : item.posterPath);
  const backdropPath = edit?.backdropPath ?? (isCopiedPicture(set?.backdropPath) ? set!.backdropPath : item.backdropPath);
  if (title === item.title && posterPath === item.posterPath && backdropPath === item.backdropPath) return item;
  return { ...item, title, posterPath, backdropPath };
};

/**
 * The languages a film's sets are fetched in: the account language, the original when "Original version" could show
 * it, and English when the account-language title is not in Latin letters.
 */
export const wantedSetLanguages = (work: OriginalWork, accountLanguage: string, accountSet?: { title: string } | null): string[] => {
  const account = languageKey(accountLanguage);
  const wanted = [account];
  const original = originalSetLanguage(work, account);
  if (original && !wanted.includes(original)) wanted.push(original);
  if (accountSet && needsTitleFallback(accountSet.title) && !wanted.includes(TITLE_FALLBACK_LANGUAGE)) {
    wanted.push(TITLE_FALLBACK_LANGUAGE);
  }
  return wanted;
};

const comparableName = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** True when `title` is one of the catalogue's names: the row title is then not the user's rename. */
export const isCatalogueName = (title: string, names: ReadonlyArray<string | null | undefined>): boolean => {
  const wanted = comparableName(title);
  return names.some((name) => typeof name === "string" && comparableName(name) === wanted);
};

/** The account's option: the account key, else the main profile's answer from before it was account-wide. */
export const accountTitleLanguage = (
  accountValue: unknown,
  mainProfileSettings: { titleLanguage?: unknown } | null | undefined
): TitleLanguage =>
  isTitleLanguage(accountValue)
    ? accountValue
    : isTitleLanguage(mainProfileSettings?.titleLanguage)
      ? mainProfileSettings.titleLanguage
      : DEFAULT_TITLE_LANGUAGE;

/**
 * True when the account must be asked "How should titles appear?": once per account, at first setup, for an
 * account whose main profile was created after the rule and which never answered (on any profile, before).
 */
export const needsAccountTitleLanguageQuestion = (
  mainProfile: { createdAt: string },
  accountValue: unknown,
  profilesSettings: ReadonlyArray<{ titleLanguage?: unknown } | null | undefined>
): boolean =>
  !isTitleLanguage(accountValue) &&
  !profilesSettings.some((settings) => isTitleLanguage(settings?.titleLanguage)) &&
  mainProfile.createdAt >= TITLE_LANGUAGE_ASKED_SINCE;
