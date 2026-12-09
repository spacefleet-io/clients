// What each profile of the account keeps for itself in the shared library (ACCT-SQUAD-02, Chris 2026-12-03): the
// library and every description of its media (titles, covers, lyrics, BPM, a user's edits) are the account's; playlists
// and Liked songs (PAR-PL-01..04), playlist tags (PAR-PL-06) and the user's own song fields with their values
// (PAR-FIELD-01) are the profile's. Badger's convention: a profile's rows carry the `p:<pid>:` prefix in their stored
// id, the main (oldest) profile keeps the unprefixed rows, so a library made before profiles is the main profile's
// as it is. The prefix lives in the stored ids alone: every reader strips it and every write adds it back
// (`scopeParrotOps`), so screens, edits and the ids inside stored JSON (a self-updating playlist's `f:<fieldId>`
// filter) only ever see the profile's own ids.
import { createParrotOp, type ParrotLibraryOp, type ParrotUserFieldKind } from "@space/parrot-library-db-definition/ops";
import type { ProfileLibraryMoves } from "@space/shared/profileStore";
import { isMainScope, MAIN_VIEWING_SCOPE, profilePrefixOfKey, type ViewingScope } from "@space/shared/profileViewing";
import type { ParrotLibraryQuery } from "./manage";
import { lastSessionSettingKey, listeningHistorySettingKey } from "./sharedSession";

export { MAIN_VIEWING_SCOPE, viewingScopeFor, type ViewingScope } from "@space/shared/profileViewing";

/** Whether a stored playlist, tag or field id belongs to the profile `scope` reads. */
export const ownedByParrotScope = (scope: ViewingScope, storedId: string): boolean =>
  isMainScope(scope) ? profilePrefixOfKey(storedId) === "" : storedId.startsWith(scope.prefix);

/** The stored id of the profile's own `id`. */
export const parrotScopedId = (scope: ViewingScope, id: string): string => `${scope.prefix}${id}`;

/** The profile's own id of a stored id it owns (`ownedByParrotScope`). */
export const parrotUnscopedId = (scope: ViewingScope, storedId: string): string => storedId.slice(scope.prefix.length);

/** The rows `scope` owns by `key`, that key without its prefix. */
export const scopedParrotRows = <Row, K extends keyof Row>(scope: ViewingScope, rows: readonly Row[], key: K): Row[] =>
  isMainScope(scope)
    ? rows.filter((row) => ownedByParrotScope(scope, row[key] as string))
    : rows.flatMap((row) => (ownedByParrotScope(scope, row[key] as string) ? [{ ...row, [key]: parrotUnscopedId(scope, row[key] as string) }] : []));

/**
 * Kept items are the device's (ACCT-SQUAD-03), a kept playlist under its stored id: a profile sees the songs and
 * albums kept here and its own kept playlists, by its own ids.
 */
export const keptEntriesForParrotScope = <Entry extends { kind: string; id: string }>(scope: ViewingScope, entries: readonly Entry[]): Entry[] =>
  entries.flatMap((entry) =>
    entry.kind !== "playlist" ? [entry] : ownedByParrotScope(scope, entry.id) ? [{ ...entry, id: parrotUnscopedId(scope, entry.id) }] : []
  );

/** The profiles (main included, by its empty prefix) whose rows are among `storedIds`, each once. */
export const parrotScopesOfIds = (storedIds: Iterable<string>): ViewingScope[] => {
  const prefixes = new Set<string>();
  for (const id of storedIds) prefixes.add(profilePrefixOfKey(id));
  return [...prefixes].map((prefix) => (prefix === "" ? MAIN_VIEWING_SCOPE : profileScope(prefix.slice(2, -1))));
};

/**
 * The library ops of a profile's edit as stored: its playlists, Liked songs, tags and fields under its prefix. Songs,
 * albums, artists, lyrics, BPM and every other change describing the media stay the account's (ACCT-SQUAD-02).
 */
export const scopeParrotOps = (scope: ViewingScope, ops: readonly ParrotLibraryOp[]): ParrotLibraryOp[] => {
  if (isMainScope(scope)) return [...ops];
  const id = (value: string) => parrotScopedId(scope, value);
  return ops.map((op): ParrotLibraryOp => {
    switch (op.type) {
      case "playlist.upsert":
      case "playlist.delete":
      case "tag.upsert":
      case "tag.delete":
      case "song_field.upsert":
      case "song_field.delete":
        return { ...op, payload: { ...op.payload, id: id(op.payload.id) } } as ParrotLibraryOp;
      case "playlist_tracks.set":
      case "playlist_filters.set":
        return { ...op, payload: { ...op.payload, playlistId: id(op.payload.playlistId) } } as ParrotLibraryOp;
      case "playlist_tags.set":
        return { ...op, payload: { playlistId: id(op.payload.playlistId), tagIds: op.payload.tagIds.map(id) } };
      case "song_field_value.set":
        return { ...op, payload: { ...op.payload, fieldId: id(op.payload.fieldId) } };
      default:
        return op;
    }
  });
};

const TABLE_SQL = (name: string) => `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${name}'`;

/** Every stored id a profile can own, and which of the tables a later schema brings the library has. */
type ParrotOwnedIds = {
  tables: { tags: boolean; filters: boolean; fields: boolean };
  playlists: string[];
  tags: string[];
  fields: string[];
  /** The playlists that keep themselves up to date (PAR-PL-07). */
  filtered: ReadonlySet<string>;
};

const readOwnedIds = async (query: ParrotLibraryQuery): Promise<ParrotOwnedIds> => {
  const has = async (table: string) => (await query<{ name: string }>(TABLE_SQL(table))).length > 0;
  const [tags, filters, fields] = await Promise.all([has("tags"), has("playlist_filters"), has("song_fields")]);
  const ids = async (sql: string) => (await query<{ id: string }>(sql)).map((row) => row.id);
  return {
    tables: { tags, filters, fields },
    playlists: await ids("SELECT id FROM playlists"),
    tags: tags ? await ids("SELECT id FROM tags") : [],
    fields: fields ? await ids("SELECT id FROM song_fields") : [],
    filtered: new Set(filters ? await ids("SELECT playlist_id AS id FROM playlist_filters") : []),
  };
};

/** The profiles holding playlists, tags or fields under their own `p:<pid>:` prefix (ACCT-PROF-02's heal reads them). */
export const parrotViewingProfileIds = async (query: ParrotLibraryQuery): Promise<string[]> => {
  const { playlists, tags, fields } = await readOwnedIds(query);
  const pids = new Set<string>();
  for (const id of [...playlists, ...tags, ...fields]) {
    const prefix = profilePrefixOfKey(id);
    if (prefix) pids.add(prefix.slice(2, -1));
  }
  return [...pids].sort();
};

type ParrotMoveContext = { now: number; newId: () => string };
type OpMeta = () => { id: string; createdAt: string };

const profileScope = (profileId: string): ViewingScope => ({ profileId, prefix: `p:${profileId}:` });

/** The ops deleting every playlist, tag and field `scope` owns. */
const wipeOps = (owned: ParrotOwnedIds, scope: ViewingScope, meta: OpMeta): ParrotLibraryOp[] => {
  const ops: ParrotLibraryOp[] = [];
  for (const id of owned.playlists.filter((id) => ownedByParrotScope(scope, id))) {
    ops.push(createParrotOp("playlist.delete", { id }, meta()));
    // playlist.delete leaves playlist_tags and playlist_filters alone, as in parrotPlaylistEditOps.
    if (owned.tables.tags) ops.push(createParrotOp("playlist_tags.set", { playlistId: id, tagIds: [] }, meta()));
    if (owned.filtered.has(id)) ops.push(createParrotOp("playlist_filters.set", { playlistId: id, filters: null }, meta()));
  }
  for (const id of owned.tags.filter((id) => ownedByParrotScope(scope, id))) ops.push(createParrotOp("tag.delete", { id }, meta()));
  for (const id of owned.fields.filter((id) => ownedByParrotScope(scope, id))) ops.push(createParrotOp("song_field.delete", { id }, meta()));
  return ops;
};

/** The profile's settings that leave or move with it (PAR-HOME-02): its last session and its listening history. */
const HOME_SETTING_KEYS = [lastSessionSettingKey, listeningHistorySettingKey];

/** A stored Home setting, raw; empty when there is none or it was cleared. */
const storedSetting = async (query: ParrotLibraryQuery, key: string): Promise<string> =>
  (await query<{ value: string | null }>("SELECT value FROM settings WHERE key = ?", [key]))[0]?.value ?? "";

/** ACCT-PROF-02: a deleted profile's playlists, Liked songs, tags, fields, last session and history leave the library with it. */
export const planParrotProfileWipe = async (query: ParrotLibraryQuery, profileId: string, ctx: ParrotMoveContext): Promise<ParrotLibraryOp[]> => {
  const createdAt = new Date(ctx.now).toISOString();
  const meta: OpMeta = () => ({ id: ctx.newId(), createdAt });
  const scope = profileScope(profileId);
  const ops = wipeOps(await readOwnedIds(query), scope, meta);
  // There is no setting delete: a cleared session or history is an empty value, which reads as none.
  for (const keyOf of HOME_SETTING_KEYS) if ((await storedSetting(query, keyOf(scope))) !== "") ops.push(createParrotOp("setting.set", { key: keyOf(scope), value: "" }, meta()));
  return ops;
};

/**
 * ACCT-PROF-02: the main profile is gone and `profileId` is the oldest left: the old main's playlists, tags and fields
 * go, and the new main's move to the unprefixed ids, so it reads them as the library's own from now on. Its last
 * session and listening history (PAR-HOME-02) take the main slots the same way; the old main's go.
 */
export const planParrotProfilePromotion = async (query: ParrotLibraryQuery, profileId: string, ctx: ParrotMoveContext): Promise<ParrotLibraryOp[]> => {
  const createdAt = new Date(ctx.now).toISOString();
  const meta: OpMeta = () => ({ id: ctx.newId(), createdAt });
  const owned = await readOwnedIds(query);
  const scope = profileScope(profileId);
  const local = (id: string) => parrotUnscopedId(scope, id);
  // Rows of `table` whose `column` is one of the profile's ids, none when it has none.
  const rowsOf = async <Row>(columns: string, table: string, column: string, ids: Iterable<string>, order = ""): Promise<Row[]> => {
    const mine = [...ids].filter((id) => ownedByParrotScope(scope, id));
    if (mine.length === 0) return [];
    return query<Row>(`SELECT ${columns} FROM ${table} WHERE ${column} IN (${mine.map(() => "?").join(", ")})${order}`, mine);
  };
  const ops = wipeOps(owned, MAIN_VIEWING_SCOPE, meta);

  const tags = await rowsOf<{ id: string; name: string; pinned: number; usedAt: number | null; createdAt: number; updatedAt: number }>(
    "id, name, pinned, used_at AS usedAt, created_at AS createdAt, updated_at AS updatedAt",
    "tags",
    "id",
    owned.tags
  );
  for (const tag of tags) ops.push(createParrotOp("tag.upsert", { ...tag, id: local(tag.id), pinned: Boolean(tag.pinned) }, meta()));

  const playlists = await rowsOf<{ id: string; name: string; createdAt: number; updatedAt: number }>("id, name, created_at AS createdAt, updated_at AS updatedAt", "playlists", "id", owned.playlists);
  const tracks = await rowsOf<{ playlistId: string; trackId: string }>("playlist_id AS playlistId, track_id AS trackId", "playlist_tracks", "playlist_id", owned.playlists, " ORDER BY playlist_id, position");
  const filters = await rowsOf<{ playlistId: string; filters: string }>("playlist_id AS playlistId, filters", "playlist_filters", "playlist_id", owned.filtered);
  const carried = owned.tables.tags ? await rowsOf<{ playlistId: string; tagId: string }>("playlist_id AS playlistId, tag_id AS tagId", "playlist_tags", "playlist_id", owned.playlists) : [];
  for (const row of playlists) {
    const playlistId = local(row.id);
    ops.push(createParrotOp("playlist.upsert", { ...row, id: playlistId }, meta()));
    const trackIds = tracks.filter((track) => track.playlistId === row.id).map((track) => track.trackId);
    if (trackIds.length > 0) ops.push(createParrotOp("playlist_tracks.set", { playlistId, trackIds }, meta()));
    const kept = filters.find((filter) => filter.playlistId === row.id);
    if (kept) ops.push(createParrotOp("playlist_filters.set", { playlistId, filters: kept.filters }, meta()));
    const tagIds = carried.filter((tag) => tag.playlistId === row.id).map((tag) => local(tag.tagId));
    if (tagIds.length > 0) ops.push(createParrotOp("playlist_tags.set", { playlistId, tagIds }, meta()));
  }

  const fields = await rowsOf<{ id: string; name: string; kind: ParrotUserFieldKind; choices: string | null; position: number; createdAt: number; updatedAt: number }>(
    "id, name, kind, choices, position, created_at AS createdAt, updated_at AS updatedAt",
    "song_fields",
    "id",
    owned.fields
  );
  for (const row of fields) ops.push(createParrotOp("song_field.upsert", { ...row, id: local(row.id), choices: row.choices ? (JSON.parse(row.choices) as string[]) : null }, meta()));
  const values = await rowsOf<{ trackId: string; fieldId: string; value: string }>("track_id AS trackId, field_id AS fieldId, value", "song_field_values", "field_id", owned.fields);
  for (const value of values) ops.push(createParrotOp("song_field_value.set", { ...value, fieldId: local(value.fieldId) }, meta()));

  ops.push(...wipeOps(owned, scope, meta));
  for (const keyOf of HOME_SETTING_KEYS) {
    const value = await storedSetting(query, keyOf(scope));
    if (value !== "" || (await storedSetting(query, keyOf(MAIN_VIEWING_SCOPE))) !== "") ops.push(createParrotOp("setting.set", { key: keyOf(MAIN_VIEWING_SCOPE), value }, meta()));
    if (value !== "") ops.push(createParrotOp("setting.set", { key: keyOf(scope), value: "" }, meta()));
  }
  return ops;
};

/**
 * ACCT-PROF-02 over a library a page or an app holds itself (the web player, the phone): `query` reads the library as
 * it is now, `save` publishes the ops (a no-op move saves nothing), `ready` throws unless the library is open and
 * synced. A heal promotes the main profile only while it still holds rows under its own prefix.
 */
export const parrotProfileLibraryMoves = (deps: {
  ready: () => Promise<void>;
  query: () => ParrotLibraryQuery;
  save: (what: string, ops: ParrotLibraryOp[]) => Promise<void>;
  newId: () => string;
  log: (message: string) => void;
}): ProfileLibraryMoves => {
  const move = async (what: "wipe" | "promote", profileId: string) => {
    const plan = what === "wipe" ? planParrotProfileWipe : planParrotProfilePromotion;
    const ops = await plan(deps.query(), profileId, { now: Date.now(), newId: deps.newId });
    deps.log(`[profiles] library ${what} for ${profileId}: ${ops.length} op(s)`);
    if (ops.length > 0) await deps.save(`profile ${what} ${profileId}`, ops);
  };
  return {
    ensureReady: deps.ready,
    wipeProfileViewing: (profileId) => move("wipe", profileId),
    promoteProfileToMain: (profileId) => move("promote", profileId),
    healMainPromotion: async (mainId) => {
      if ((await parrotViewingProfileIds(deps.query())).includes(mainId)) await move("promote", mainId);
    },
    listViewingProfileIds: () => parrotViewingProfileIds(deps.query()),
  };
};
