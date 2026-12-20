/**
 * UX-SET-04: the one order every app's Settings follows (Chris 2026-12-19). Each app maps its own sections onto these
 * categories and derives its order from here, skipping the categories it does not have, so no app can drift.
 *
 * - account: email, plan, storage used, devices & pairing, sign out
 * - profiles, playback, downloads (downloads and offline content), library, language
 * - privacy: error reports
 * - help: help & feedback
 * - advanced: the hidden layer of advanced options (collapsed by default), just before About
 * - about: version, updates, open source, credits
 */
export const SETTINGS_ORDER = [
  "account",
  "profiles",
  "playback",
  "downloads",
  "library",
  "language",
  "privacy",
  "help",
  "advanced",
  "about",
] as const;

export type SettingsCategory = (typeof SETTINGS_ORDER)[number];

/** Settings opens on Account, where the plan and storage used are. */
export const SETTINGS_OPENS_ON = "account" satisfies SettingsCategory;

const RANK: Record<SettingsCategory, number> = Object.fromEntries(
  SETTINGS_ORDER.map((category, index) => [category, index]),
) as Record<SettingsCategory, number>;

/** The position of a category in the common order. */
export const settingsCategoryRank = (category: SettingsCategory): number => RANK[category];

/**
 * An app's sections in the common order. Sections of one category keep the order they are given in, so an app still
 * orders the rows inside a category itself (for example Account before Security on the desktop).
 */
export const orderSettings = <T>(items: readonly T[], categoryOf: (item: T) => SettingsCategory): T[] =>
  items
    .map((item, index) => ({ item, index, rank: RANK[categoryOf(item)] }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item);
