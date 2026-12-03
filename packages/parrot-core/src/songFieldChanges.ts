// PAR-FIELD-01: a field renamed, its options added, renamed or removed, or the field deleted, from a song's Edit
// details. Unlike a song's own values these reach every song and every playlist that keeps itself up to date
// (PAR-PL-07), so they are planned against the library as it is when the edit is saved.
import { createParrotOp, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { parrotFiltersAfterFieldChanges } from "./libraryView";
import type { ParrotLibraryQuery } from "./manage";
import { decodeParrotPlaylistFilters, encodeParrotPlaylistFilters, PLAYLIST_FILTER_TABLES_SQL, PLAYLIST_FILTERS_SQL, type ParrotPlaylistFiltersRow } from "./playlists";
import { MAIN_VIEWING_SCOPE, parrotScopedId, scopedParrotRows, type ViewingScope } from "./profileScope";
import {
  encodeParrotSongFieldValue,
  decodeParrotSongFieldValue,
  findParrotSongFieldByName,
  parrotSongFieldUpsertOp,
  remapParrotSongChoices,
  SONG_FIELD_TABLES_SQL,
  SONG_FIELDS_SQL,
  type ParrotSongFieldRow,
  type ParrotSongMoreEdit,
} from "./songFields";

/**
 * The ops that make the field changes of `more` true on every song: the fields as they are now (a field another device
 * deleted meanwhile is left gone, and a rename onto a name another field took meanwhile keeps the stored name), each
 * song's picks following its options' new names, the deleted fields with their values, then each self-updating
 * playlist without the filters on a deleted field. The song's own values come after these (`parrotSongMoreOps`).
 * Only `ctx.scope`'s profile's fields and playlists (PAR-FIELD-01); the ops name them by its own ids, for
 * `scopeParrotOps` to store under its prefix.
 */
export const planParrotSongFieldChanges = async (
  query: ParrotLibraryQuery,
  more: ParrotSongMoreEdit,
  ctx: { now: number; newId: () => string; scope?: ViewingScope }
): Promise<ParrotLibraryOp[]> => {
  const changed = more.changed ?? [];
  const deleted = more.deleted ?? [];
  const choices = more.choices ?? {};
  if (changed.length === 0 && deleted.length === 0 && Object.keys(choices).length === 0) return [];
  if ((await query<{ name: string }>(SONG_FIELD_TABLES_SQL)).length === 0) return [];
  const scope = ctx.scope ?? MAIN_VIEWING_SCOPE;
  const meta = () => ({ id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
  const ops: ParrotLibraryOp[] = [];
  const stored = scopedParrotRows(scope, await query<ParrotSongFieldRow>(SONG_FIELDS_SQL), "id");
  const gone = new Set(deleted);
  const live = new Map(stored.filter((row) => !gone.has(row.id)).map((row) => [row.id, row]));
  for (const def of changed) {
    const row = live.get(def.id);
    if (!row) continue;
    const others = [...live.values()].filter((other) => other.id !== def.id);
    const name = findParrotSongFieldByName(others, def.name) ? row.name : def.name;
    ops.push(parrotSongFieldUpsertOp({ ...def, name }, ctx, meta()));
    live.set(def.id, { ...row, name });
  }
  for (const [fieldId, map] of Object.entries(choices)) {
    const row = live.get(fieldId);
    if (!row || row.kind !== "choice" || Object.keys(map).length === 0) continue;
    const values = await query<{ trackId: string; value: string }>("SELECT track_id AS trackId, value FROM song_field_values WHERE field_id = ?", [parrotScopedId(scope, fieldId)]);
    for (const { trackId, value } of values) {
      const picks = decodeParrotSongFieldValue("choice", value);
      if (!Array.isArray(picks)) continue;
      const next = encodeParrotSongFieldValue("choice", remapParrotSongChoices(picks as readonly string[], map));
      if (next !== value) ops.push(createParrotOp("song_field_value.set", { trackId, fieldId, value: next }, meta()));
    }
  }
  for (const id of deleted) if (stored.some((row) => row.id === id)) ops.push(createParrotOp("song_field.delete", { id }, meta()));
  if ((await query<{ name: string }>(PLAYLIST_FILTER_TABLES_SQL)).length > 0) {
    for (const row of scopedParrotRows(scope, await query<ParrotPlaylistFiltersRow>(PLAYLIST_FILTERS_SQL), "playlistId")) {
      const filters = decodeParrotPlaylistFilters(row.filters);
      const next = encodeParrotPlaylistFilters(parrotFiltersAfterFieldChanges(filters, { deleted, choices }));
      if (next !== encodeParrotPlaylistFilters(filters)) ops.push(createParrotOp("playlist_filters.set", { playlistId: row.playlistId, filters: next }, meta()));
    }
  }
  return ops;
};
