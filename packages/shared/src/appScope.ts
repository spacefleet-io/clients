export const SPACE_APP_HEADER = "x-space-app";

export const SPACE_APP_IDS = ["badger", "parrot", "dodo"] as const;

export type SpaceAppId = (typeof SPACE_APP_IDS)[number];

/** The apps that keep an encrypted library (a SQLite snapshot plus an op stream), all under the account's one key
 * (PRIV-KEY-06): a key change re-encrypts them together, an erase empties them together. */
export const LIBRARY_KEY_APP_IDS: readonly SpaceAppId[] = ["badger", "parrot", "dodo"];

/** The other apps whose library a key change in `app` re-encrypts, and a key is tried on (PRIV-KEY-06). */
export const otherLibraryAppsOf = (app: SpaceAppId): readonly SpaceAppId[] => LIBRARY_KEY_APP_IDS.filter((other) => other !== app);

export const DEFAULT_SPACE_APP_ID: SpaceAppId = "badger";

export const isSpaceAppId = (value: string): value is SpaceAppId =>
  (SPACE_APP_IDS as readonly string[]).includes(value);

export const normalizeSpaceAppId = (value: unknown): SpaceAppId | null => {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  return isSpaceAppId(normalized) ? normalized : null;
};

/** The app's name as people see it; the same in every language ("Parrot on Studio laptop wants to sign in", ACCT-PAIR-05). */
export const SPACE_APP_NAMES: Record<SpaceAppId, string> = {
  badger: "Badger",
  parrot: "Parrot",
  dodo: "Dodo",
};

/** The other app of the same suite on the same device (ACCT-PAIR-07): a signed-in Badger signs in a new Parrot on that
 * phone or computer without a typed code, and the reverse. Apps outside the pair have none. */
const SIBLING_APPS: Partial<Record<SpaceAppId, SpaceAppId>> = { badger: "parrot", parrot: "badger" };

export const siblingAppOf = (app: SpaceAppId): SpaceAppId | null => SIBLING_APPS[app] ?? null;
