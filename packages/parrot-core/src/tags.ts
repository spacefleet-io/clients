// Playlist tags (PAR-PL-06), the logic every Parrot surface shares: reading them out of the decrypted library and the
// orders and filters the Playlists page shows them in. Tag edits travel with the playlist edits (./playlists), so they
// save like any playlist change (PAR-PL-03).
//
// A tag lives on its own: taken off its last playlist (or that playlist deleted), it stays with no playlist until the
// user deletes it from the A–Z list, where he can also make one with no playlist and rename one (onto another tag's
// name, the two merge).
import type { ParrotPlaylist } from "./playlists";
import { MAIN_VIEWING_SCOPE, scopedParrotRows, type ViewingScope } from "./profileScope";

/** Longest tag name kept; a longer one is cut. */
export const PARROT_TAG_NAME_MAX = 40;

/** Whether the library holds the tag tables (schema 12): a library no tag op ever touched has none (API-VER-01). */
export const TAG_TABLES_SQL = `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tags'`;
/** The tags (parameterless), any order. */
export const TAGS_SQL = `SELECT id, name, pinned, used_at AS usedAt, created_at AS createdAt, updated_at AS updatedAt FROM tags`;
/** Which playlists carry which tags. */
export const PLAYLIST_TAGS_SQL = `SELECT playlist_id AS playlistId, tag_id AS tagId FROM playlist_tags`;

export type ParrotTagRow = { id: string; name: string; pinned: number | boolean; usedAt: number | null; createdAt: number; updatedAt: number };
export type ParrotPlaylistTagRow = { playlistId: string; tagId: string };

/** A tag with the playlists carrying it. `usedAt`: when it was last put on a playlist or picked as a filter. */
export type ParrotTag = { id: string; name: string; pinned: boolean; usedAt: number | null; createdAt: number; updatedAt: number; playlistIds: string[] };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });

/**
 * The tags A–Z, each with the playlists carrying it; a row naming a playlist that is gone is left out. Only `scope`'s
 * profile's tags (ACCT-SQUAD-02), ids without its prefix.
 */
export const buildParrotTags = (
  allRows: readonly ParrotTagRow[],
  allPlaylistTagRows: readonly ParrotPlaylistTagRow[],
  playlistIds?: ReadonlySet<string>,
  scope: ViewingScope = MAIN_VIEWING_SCOPE
): ParrotTag[] => {
  const rows = scopedParrotRows(scope, allRows, "id");
  const carriers = new Map<string, string[]>();
  for (const row of scopedParrotRows(scope, scopedParrotRows(scope, allPlaylistTagRows, "playlistId"), "tagId")) {
    if (playlistIds && !playlistIds.has(row.playlistId)) continue;
    const list = carriers.get(row.tagId);
    if (list) {
      if (!list.includes(row.playlistId)) list.push(row.playlistId);
    } else carriers.set(row.tagId, [row.playlistId]);
  }
  return rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      pinned: Boolean(row.pinned),
      usedAt: row.usedAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      playlistIds: carriers.get(row.id) ?? [],
    }))
    .sort(byName);
};

/** The library's tags of `scope`'s profile, A–Z, read through any SQLite client's `all`; none on a library below schema 12. */
export const readParrotTags = (all: <T>(sql: string) => T[], playlists?: readonly Pick<ParrotPlaylist, "id">[], scope: ViewingScope = MAIN_VIEWING_SCOPE): ParrotTag[] => {
  if (all<{ name: string }>(TAG_TABLES_SQL).length === 0) return [];
  return buildParrotTags(
    all<ParrotTagRow>(TAGS_SQL),
    all<ParrotPlaylistTagRow>(PLAYLIST_TAGS_SQL),
    playlists ? new Set(playlists.map((playlist) => playlist.id)) : undefined,
    scope
  );
};

/** A tag name as stored: spaces trimmed and collapsed, at most PARROT_TAG_NAME_MAX characters; "" when nothing is left. */
export const cleanTagName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, PARROT_TAG_NAME_MAX).trim();

/** The tag already called `name`, ignoring case and accents: making "Chill" when "chill" exists reuses it. */
export const findTagByName = <Tag extends { name: string }>(tags: readonly Tag[], name: string): Tag | undefined => {
  const clean = cleanTagName(name);
  return clean ? tags.find((tag) => tag.name.localeCompare(clean, undefined, { sensitivity: "base" }) === 0) : undefined;
};

/** The tags a playlist carries, A–Z: its stamps on a tile and its chips on its page. */
export const playlistTags = (tags: readonly ParrotTag[], playlistId: string): ParrotTag[] => tags.filter((tag) => tag.playlistIds.includes(playlistId));

/** The playlists carrying every picked tag (All playlists with tags picked); all of them when none is picked. */
export const filterPlaylistsByTags = <Playlist extends { id: string }>(playlists: readonly Playlist[], tags: readonly ParrotTag[], pickedIds: readonly string[]): Playlist[] => {
  if (pickedIds.length === 0) return [...playlists];
  const carriers = pickedIds.map((id) => new Set(tags.find((tag) => tag.id === id)?.playlistIds ?? []));
  return playlists.filter((playlist) => carriers.every((set) => set.has(playlist.id)));
};

/** The chip line's order: pinned tags A–Z, then the most recently used, then the rest A–Z. */
export const tagLineOrder = (tags: readonly ParrotTag[]): ParrotTag[] =>
  [...tags].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (a.pinned ? 0 : (b.usedAt ?? -1) - (a.usedAt ?? -1)) ||
      byName(a, b)
  );

/** A tag's letter in the A–Z list: its first letter without accents, "#" for a digit or a sign. */
export const tagLetter = (name: string) => {
  const first = name.normalize("NFD").replace(/\p{M}/gu, "").charAt(0).toLocaleUpperCase();
  return /\p{L}/u.test(first) ? first : "#";
};

/** The A–Z list behind "All tags (N)": one group per letter, "#" first, each group A–Z. */
export const tagsAtoZ = (tags: readonly ParrotTag[]): { letter: string; tags: ParrotTag[] }[] => {
  const groups = new Map<string, ParrotTag[]>();
  for (const tag of [...tags].sort(byName)) {
    const letter = tagLetter(tag.name);
    const group = groups.get(letter);
    if (group) group.push(tag);
    else groups.set(letter, [tag]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "#" ? -1 : b === "#" ? 1 : a.localeCompare(b)))
    .map(([letter, list]) => ({ letter, tags: list }));
};

/** The songs ▶ plays for a tag: every playlist carrying it in the Playlists page's order, each song once. */
export const tagSongIds = (playlists: readonly Pick<ParrotPlaylist, "id" | "trackIds">[], tag: Pick<ParrotTag, "playlistIds">): string[] => {
  const carriers = new Set(tag.playlistIds);
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const playlist of playlists) {
    if (!carriers.has(playlist.id)) continue;
    for (const id of playlist.trackIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
};
