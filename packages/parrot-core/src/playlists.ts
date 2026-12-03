// Playlists and Liked songs (PAR-PL-01..05), the logic every Parrot surface shares: reading them out of the decrypted
// library (plain SQL, like ./queries) and turning the user's edits into library ops. An edit names what the user
// meant ("add these songs", "like this song"), not the rows it produced, so a save that lost a race against another
// device rebuilds its ops on the newer library and keeps both devices' changes (PAR-PL-03).
import { buildParrotOpStatements, createParrotOp, type ParrotLibraryOp, type TagRow } from "@space/parrot-library-db-definition/ops";
import {
  formatParrotSongFieldValue,
  parrotSmartPlaylistSongs,
  parrotSongFieldName,
  parseParrotSongFilters,
  type ParrotLibraryFilters,
  type ParrotLibrarySongFacts,
  type ParrotSongFieldId,
  type ParrotSongMatchContext,
} from "./libraryView";
import type { ParrotShellKey } from "./shellStrings";
import type { ParrotSongFieldDef } from "./songFields";
import { MAIN_VIEWING_SCOPE, scopedParrotRows, scopeParrotOps, type ViewingScope } from "./profileScope";
import { buildParrotTags, cleanTagName, findTagByName, readParrotTags, type ParrotTag } from "./tags";

/** The fixed playlist behind the heart (PAR-PL-04): made on the first like, always first, never renamed or deleted. */
export const PARROT_LIKED_PLAYLIST_ID = "liked-songs";
/** Its stored name; every screen shows it in the app's language instead (`playlists.liked`). */
export const PARROT_LIKED_PLAYLIST_NAME = "Liked songs";
/** Longest playlist name kept; a longer one is cut. */
export const PARROT_PLAYLIST_NAME_MAX = 100;

/** The playlists (parameterless), any order: `buildParrotPlaylists` sorts them. */
export const PLAYLISTS_SQL = `SELECT id, name, created_at AS createdAt, updated_at AS updatedAt FROM playlists`;
/** Every playlist's songs, each playlist's in its order. */
export const PLAYLIST_TRACKS_SQL = `SELECT playlist_id AS playlistId, track_id AS trackId FROM playlist_tracks ORDER BY playlist_id, position`;

/** Whether the library holds playlists that keep themselves up to date (schema 14 on, PAR-PL-07). */
export const PLAYLIST_FILTER_TABLES_SQL = `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'playlist_filters'`;
/** The filters of each playlist that keeps itself up to date (PAR-PL-07). */
export const PLAYLIST_FILTERS_SQL = `SELECT playlist_id AS playlistId, filters FROM playlist_filters`;

export type ParrotPlaylistRow = { id: string; name: string; createdAt: number; updatedAt: number };
export type ParrotPlaylistTrackRow = { playlistId: string; trackId: string };
export type ParrotPlaylistFiltersRow = { playlistId: string; filters: string };

/**
 * A playlist with its songs in order; a song may be in it more than once. One with `filters` keeps itself up to date
 * (PAR-PL-07): it stores no songs, and `withParrotSmartPlaylistSongs` works its songs out from the library.
 */
export type ParrotPlaylist = ParrotPlaylistRow & { trackIds: string[]; trackCount: number; filters?: ParrotLibraryFilters };

export const isLikedPlaylist = (id: string) => id === PARROT_LIKED_PLAYLIST_ID;

/** A playlist that keeps itself up to date from its Songs filters (PAR-PL-07): songs are never added or removed by hand. */
export const isSmartPlaylist = (playlist: Pick<ParrotPlaylist, "filters">): playlist is Pick<ParrotPlaylist, "filters"> & { filters: ParrotLibraryFilters } =>
  !!playlist.filters;

/** The filters as stored in `playlist_filters.filters`: an object, so later versions can store more next to them. */
export const encodeParrotPlaylistFilters = (filters: ParrotLibraryFilters) => JSON.stringify({ filters });

/** Stored filters read back leniently: an unreadable value keeps no filter (every song), a filter this app does not know is left out. */
export const decodeParrotPlaylistFilters = (stored: string): ParrotLibraryFilters => {
  try {
    const value: unknown = JSON.parse(stored);
    return parseParrotSongFilters(value && typeof value === "object" && "filters" in value ? value.filters : undefined);
  } catch {
    return {};
  }
};

/**
 * Liked songs first, then the others by name, then oldest first. `scope`: the profile whose playlists these are
 * (ACCT-SQUAD-02), their ids without its `p:<pid>:` prefix; the main profile's by default.
 */
export const buildParrotPlaylists = (
  allRows: readonly ParrotPlaylistRow[],
  allTrackRows: readonly ParrotPlaylistTrackRow[],
  allFilterRows: readonly ParrotPlaylistFiltersRow[] = [],
  scope: ViewingScope = MAIN_VIEWING_SCOPE
): ParrotPlaylist[] => {
  const rows = scopedParrotRows(scope, allRows, "id");
  const trackRows = scopedParrotRows(scope, allTrackRows, "playlistId");
  const filters = new Map(scopedParrotRows(scope, allFilterRows, "playlistId").map((row) => [row.playlistId, decodeParrotPlaylistFilters(row.filters)]));
  const songs = new Map<string, string[]>();
  for (const row of trackRows) {
    const list = songs.get(row.playlistId);
    if (list) list.push(row.trackId);
    else songs.set(row.playlistId, [row.trackId]);
  }
  return rows
    .map((row) => {
      const trackIds = songs.get(row.id) ?? [];
      const playlist: ParrotPlaylist = { id: row.id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt, trackIds, trackCount: trackIds.length };
      const kept = isLikedPlaylist(row.id) ? undefined : filters.get(row.id);
      return kept ? { ...playlist, filters: kept } : playlist;
    })
    .sort(
      (a, b) =>
        Number(isLikedPlaylist(b.id)) - Number(isLikedPlaylist(a.id)) ||
        a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) ||
        a.createdAt - b.createdAt
    );
};

/**
 * The playlists to show: Liked songs always first (PAR-PL-02), even before the first heart stores it (#5510); the
 * stand-in is empty. Edits are built on the stored playlists: the first like, add or tag makes the row.
 */
export const withParrotLikedPlaylist = (playlists: ParrotPlaylist[]): ParrotPlaylist[] =>
  playlists.some((playlist) => isLikedPlaylist(playlist.id))
    ? playlists
    : [{ id: PARROT_LIKED_PLAYLIST_ID, name: PARROT_LIKED_PLAYLIST_NAME, createdAt: 0, updatedAt: 0, trackIds: [], trackCount: 0 }, ...playlists];

/**
 * The library's playlists, sorted, read through any SQLite client's `all` (node:sqlite, sql.js, the phone's). A playlist
 * that keeps itself up to date comes with its filters and no songs: `withParrotSmartPlaylistSongs` fills them in. Only
 * `scope`'s profile's playlists (ACCT-SQUAD-02).
 */
export const readParrotPlaylists = (all: <T>(sql: string) => T[], scope: ViewingScope = MAIN_VIEWING_SCOPE): ParrotPlaylist[] =>
  buildParrotPlaylists(
    all<ParrotPlaylistRow>(PLAYLISTS_SQL),
    all<ParrotPlaylistTrackRow>(PLAYLIST_TRACKS_SQL),
    all<{ name: string }>(PLAYLIST_FILTER_TABLES_SQL).length > 0 ? all<ParrotPlaylistFiltersRow>(PLAYLIST_FILTERS_SQL) : [],
    scope
  );

/**
 * PAR-PL-07: each playlist that keeps itself up to date holding the songs its filters keep in `songs` right now, the
 * most recently added first; the device works them out on every read, so a song imported or edited to match joins and
 * one that stops matching leaves. Other playlists are returned as they are.
 */
export const withParrotSmartPlaylistSongs = <P extends Pick<ParrotPlaylist, "filters" | "trackIds" | "trackCount">>(
  playlists: readonly P[],
  songs: readonly ParrotLibrarySongFacts[],
  context: ParrotSongMatchContext
): P[] =>
  playlists.map((playlist) => {
    if (!playlist.filters) return playlist;
    const trackIds = parrotSmartPlaylistSongs(songs, playlist.filters, context).map((song) => song.id);
    return { ...playlist, trackIds, trackCount: trackIds.length };
  });

/** The words a default name for a playlist that keeps itself up to date is made of (the Filter panel's). */
export type ParrotSmartPlaylistNameText = (key: ParrotShellKey, vars?: Record<string, string>) => string;

/**
 * The name a playlist saved from the Songs filters is offered (PAR-PL-07), the user editing it before saving: the
 * filters in the Filter panel's order joined by " · ", such as "Lindy hop · BPM 120–130".
 */
export const parrotSmartPlaylistName = (filters: ParrotLibraryFilters, defs: readonly ParrotSongFieldDef[], t: ParrotSmartPlaylistNameText): string => {
  const fieldName = (field: ParrotSongFieldId) => parrotSongFieldName(field, defs, (key) => t(key));
  const value = (field: ParrotSongFieldId, n: number) => formatParrotSongFieldValue(field, n, defs);
  const parts: string[] = [];
  if (filters.genre) parts.push(filters.genre);
  if (filters.decade !== undefined) parts.push(t("library.decade", { decade: String(filters.decade) }));
  if (filters.liked) parts.push(t("library.filterLiked"));
  if (filters.lyrics) parts.push(t("library.filterLyrics"));
  if (filters.lossless) parts.push(t("library.filterLossless"));
  for (const [field, range] of Object.entries(filters.ranges ?? {}) as Array<[ParrotSongFieldId, { min?: number; max?: number } | undefined]>) {
    const name = fieldName(field);
    if (!name || !range) continue;
    if (range.min !== undefined && range.max !== undefined) parts.push(`${name} ${value(field, range.min)}–${value(field, range.max)}`);
    else if (range.min !== undefined) parts.push(`${name} ≥ ${value(field, range.min)}`);
    else if (range.max !== undefined) parts.push(`${name} ≤ ${value(field, range.max)}`);
  }
  for (const list of Object.values(filters.picks ?? {})) if (list?.length) parts.push(list.join(", "));
  for (const field of Object.keys(filters.yes ?? {}) as ParrotSongFieldId[]) {
    const name = filters.yes?.[field as keyof typeof filters.yes] ? fieldName(field) : "";
    if (name) parts.push(name);
  }
  return cleanPlaylistName(parts.join(" · "));
};

/** The playlists and their tags (PAR-PL-06): what the playlist edits are made against. */
export type ParrotPlaylistLibrary = { playlists: ParrotPlaylist[]; tags: ParrotTag[] };

/** The library's playlists and tags of `scope`'s profile, read through any SQLite client's `all`; no tags below schema 12. */
export const readParrotPlaylistLibrary = (all: <T>(sql: string) => T[], scope: ViewingScope = MAIN_VIEWING_SCOPE): ParrotPlaylistLibrary => {
  const playlists = readParrotPlaylists(all, scope);
  return { playlists, tags: readParrotTags(all, playlists, scope) };
};

/** Every SQL statement `ops` run, in order; each client runs them on its own SQLite in one transaction. */
export const parrotOpStatements = (ops: readonly ParrotLibraryOp[]) =>
  ops.flatMap((op) => Object.values(buildParrotOpStatements(op)).flatMap((statements) => statements ?? []));

/** A name as stored: spaces trimmed and collapsed, at most PARROT_PLAYLIST_NAME_MAX characters; "" when nothing is left. */
export const cleanPlaylistName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, PARROT_PLAYLIST_NAME_MAX).trim();

export const isLikedSong = (playlists: readonly Pick<ParrotPlaylist, "id" | "trackIds">[], trackId: string) =>
  playlists.find((playlist) => isLikedPlaylist(playlist.id))?.trackIds.includes(trackId) ?? false;

/** A playlist's songs in its order, each with its place in the playlist; a song no longer in the library is left out. */
export const playlistEntries = <Song extends { id: string }>(
  playlist: Pick<ParrotPlaylist, "trackIds">,
  songs: readonly Song[]
): { song: Song; position: number }[] => {
  const byId = new Map(songs.map((song) => [song.id, song]));
  return playlist.trackIds.flatMap((trackId, position) => {
    const song = byId.get(trackId);
    return song ? [{ song, position }] : [];
  });
};

/** What the user did to their playlists. Positions and names are what the user saw when they did it. */
export type ParrotPlaylistEdit =
  /** With `filters`, a playlist that keeps itself up to date (PAR-PL-07): `trackIds` is ignored. */
  | { kind: "create"; id: string; name: string; trackIds?: string[]; filters?: ParrotLibraryFilters }
  /** PAR-PL-07: changes the filters of a playlist that keeps itself up to date; ignored on any other playlist. */
  | { kind: "setFilters"; id: string; filters: ParrotLibraryFilters }
  | { kind: "rename"; id: string; name: string }
  | { kind: "delete"; id: string }
  | { kind: "add"; id: string; trackIds: string[] }
  /** Takes out the song at `position`; when other changes moved it, the first `trackId` left in the playlist. */
  | { kind: "remove"; id: string; position: number; trackId: string }
  /** `liked` is the state the heart was set to, so replaying it twice changes nothing more. */
  | { kind: "like"; trackId: string; liked: boolean }
  /**
   * PAR-PL-06: puts a tag on a playlist. A `tagId` the library does not hold makes the tag, called `name`; when a tag
   * of that name exists already (ignoring case), that one is put on instead.
   */
  | { kind: "tag"; id: string; tagId: string; name?: string }
  /** Takes a tag off a playlist; a tag no playlist carries any more stays, with no playlist. */
  | { kind: "untag"; id: string; tagId: string }
  /** PAR-PL-06: makes a tag no playlist carries yet; a tag of that name existing already (ignoring case and accents) is kept as it is. */
  | { kind: "createTag"; tagId: string; name: string }
  /**
   * PAR-PL-06: renames a tag. When another tag has the new name already (ignoring case and accents), the two merge into
   * that one: it goes on every playlist carrying the renamed tag, is pinned if either was, and the renamed tag is deleted.
   */
  | { kind: "renameTag"; tagId: string; name: string }
  /** PAR-PL-06: deletes a tag, taking it off every playlist. */
  | { kind: "deleteTag"; tagId: string }
  | { kind: "pinTag"; tagId: string; pinned: boolean }
  /** Tags picked as a filter: they move up the chip line. */
  | { kind: "useTag"; tagIds: string[] };

/** The edit "＋ Tag" makes for a typed name: the existing tag of that name, or a new one with a fresh id. */
export const newTagEdit = (playlistId: string, name: string, tags: readonly Pick<ParrotTag, "id" | "name">[], newId: () => string): Extract<ParrotPlaylistEdit, { kind: "tag" }> => {
  const existing = findTagByName(tags, name);
  return existing ? { kind: "tag", id: playlistId, tagId: existing.id } : { kind: "tag", id: playlistId, tagId: newId(), name: cleanTagName(name) };
};

/** PAR-PL-07: a new playlist that keeps itself up to date from these Songs filters. */
export const newSmartPlaylistEdit = (name: string, newId: () => string, filters: ParrotLibraryFilters): ParrotPlaylistEdit & { kind: "create" } => ({
  kind: "create",
  id: `pl-${newId()}`,
  name,
  filters,
});

/** A new playlist with a fresh id, so songs can be added to it in the same save. */
export const newPlaylistEdit = (name: string, newId: () => string, trackIds: string[] = []): ParrotPlaylistEdit & { kind: "create" } => ({
  kind: "create",
  id: `pl-${newId()}`,
  name,
  trackIds,
});

/** The heart's edit: likes the song when it is not liked yet, unlikes it when it is. */
export const toggleLikeEdit = (playlists: readonly Pick<ParrotPlaylist, "id" | "trackIds">[], trackId: string): ParrotPlaylistEdit => ({
  kind: "like",
  trackId,
  liked: !isLikedSong(playlists, trackId),
});

type Playlists = readonly Pick<ParrotPlaylist, "id" | "trackIds">[];

/**
 * Whether every one of these songs is in Liked songs (an album's heart is filled then); false for none. `liked` lets
 * an app count likes it has not saved yet (the phone's editor); by default it reads `playlists`.
 */
export const areAllLiked = (
  playlists: Playlists,
  trackIds: readonly string[],
  liked: (trackId: string) => boolean = (trackId) => isLikedSong(playlists, trackId)
) => trackIds.length > 0 && trackIds.every(liked);

/** An album's heart: likes the songs not liked yet, or unlikes them all when every one is liked already. */
export const toggleLikeAllEdits = (
  playlists: Playlists,
  trackIds: readonly string[],
  liked: (trackId: string) => boolean = (trackId) => isLikedSong(playlists, trackId)
): Extract<ParrotPlaylistEdit, { kind: "like" }>[] => {
  const next = !areAllLiked(playlists, trackIds, liked);
  return trackIds.filter((trackId) => liked(trackId) !== next).map((trackId) => ({ kind: "like", trackId, liked: next }));
};

/** `scope`: the profile editing, whose playlists and tags `library` holds; its ops land under its prefix (ACCT-SQUAD-02). */
export type ParrotPlaylistEditContext = { now: number; newId: () => string; scope?: ViewingScope };

type Draft = {
  row: ParrotPlaylistRow;
  trackIds: string[];
  tagIds: string[];
  filters?: ParrotLibraryFilters;
  rowChanged: boolean;
  tracksChanged: boolean;
  tagsChanged: boolean;
  filtersChanged?: boolean;
};
type TagDraft = { row: TagRow; changed: boolean };

/**
 * The ops that make `edits` true on a library holding `library`'s playlists and tags. An edit whose playlist no longer
 * exists (another device deleted it) is dropped, as is a rename or delete of Liked songs and an empty name. Only an edit
 * that uses tags makes a tag op, so a library whose playlists are never tagged stays at its schema (API-VER-01); the
 * same goes for filters (PAR-PL-07). Songs are never added to or removed from a playlist that keeps itself up to date.
 */
export const parrotPlaylistEditOps = (
  library: Readonly<ParrotPlaylistLibrary>,
  edits: readonly ParrotPlaylistEdit[],
  context: ParrotPlaylistEditContext
): ParrotLibraryOp[] => {
  const carried = new Map<string, string[]>();
  for (const tag of library.tags) for (const playlistId of tag.playlistIds) carried.set(playlistId, [...(carried.get(playlistId) ?? []), tag.id]);
  const drafts = new Map<string, Draft>(
    library.playlists.map((playlist) => [
      playlist.id,
      {
        row: { id: playlist.id, name: playlist.name, createdAt: playlist.createdAt, updatedAt: playlist.updatedAt },
        trackIds: [...playlist.trackIds],
        tagIds: carried.get(playlist.id) ?? [],
        filters: playlist.filters,
        rowChanged: false,
        tracksChanged: false,
        tagsChanged: false,
      },
    ])
  );
  const tagDrafts = new Map<string, TagDraft>(
    library.tags.map(({ playlistIds: _carriers, ...row }) => [row.id, { row, changed: false }])
  );
  // Tags deleted or merged into another: their rows go at the end.
  const goneTags = new Set<string>();
  const deleted = new Set<string>();
  const { now } = context;
  const touch = (draft: Draft, tracks: boolean) => {
    draft.rowChanged = true;
    draft.row = { ...draft.row, updatedAt: now };
    if (tracks) draft.tracksChanged = true;
  };
  const liked = () => {
    let draft = drafts.get(PARROT_LIKED_PLAYLIST_ID);
    if (!draft) {
      draft = { row: { id: PARROT_LIKED_PLAYLIST_ID, name: PARROT_LIKED_PLAYLIST_NAME, createdAt: now, updatedAt: now }, trackIds: [], tagIds: [], rowChanged: true, tracksChanged: false, tagsChanged: false };
      drafts.set(PARROT_LIKED_PLAYLIST_ID, draft);
      deleted.delete(PARROT_LIKED_PLAYLIST_ID);
    }
    return draft;
  };

  for (const edit of edits) {
    switch (edit.kind) {
      case "create": {
        const name = cleanPlaylistName(edit.name);
        if (!name || isLikedPlaylist(edit.id) || drafts.has(edit.id)) break;
        const row = { id: edit.id, name, createdAt: now, updatedAt: now };
        if (edit.filters) {
          drafts.set(edit.id, { row, trackIds: [], tagIds: [], filters: edit.filters, rowChanged: true, tracksChanged: false, tagsChanged: false, filtersChanged: true });
        } else {
          const trackIds = [...(edit.trackIds ?? [])];
          drafts.set(edit.id, { row, trackIds, tagIds: [], rowChanged: true, tracksChanged: trackIds.length > 0, tagsChanged: false });
        }
        deleted.delete(edit.id);
        break;
      }
      case "setFilters": {
        const draft = drafts.get(edit.id);
        if (!draft?.filters || JSON.stringify(draft.filters) === JSON.stringify(edit.filters)) break;
        draft.filters = edit.filters;
        draft.filtersChanged = true;
        touch(draft, false);
        break;
      }
      case "rename": {
        const draft = drafts.get(edit.id);
        const name = cleanPlaylistName(edit.name);
        if (!draft || !name || isLikedPlaylist(edit.id) || name === draft.row.name) break;
        draft.row = { ...draft.row, name };
        touch(draft, false);
        break;
      }
      case "delete": {
        const draft = drafts.get(edit.id);
        if (isLikedPlaylist(edit.id) || !draft) break;
        drafts.delete(edit.id);
        deleted.add(edit.id);
        break;
      }
      case "add": {
        const draft = isLikedPlaylist(edit.id) ? liked() : drafts.get(edit.id);
        if (!draft || draft.filters || edit.trackIds.length === 0) break;
        draft.trackIds.push(...edit.trackIds);
        touch(draft, true);
        break;
      }
      case "remove": {
        const draft = drafts.get(edit.id);
        if (!draft || draft.filters) break;
        const index = draft.trackIds[edit.position] === edit.trackId ? edit.position : draft.trackIds.indexOf(edit.trackId);
        if (index < 0) break;
        draft.trackIds.splice(index, 1);
        touch(draft, true);
        break;
      }
      case "like": {
        if (edit.liked) {
          const draft = liked();
          if (draft.trackIds.includes(edit.trackId)) break;
          draft.trackIds.push(edit.trackId);
          touch(draft, true);
        } else {
          const draft = drafts.get(PARROT_LIKED_PLAYLIST_ID);
          if (!draft?.trackIds.includes(edit.trackId)) break;
          draft.trackIds = draft.trackIds.filter((id) => id !== edit.trackId);
          touch(draft, true);
        }
        break;
      }
      case "tag": {
        const draft = isLikedPlaylist(edit.id) ? liked() : drafts.get(edit.id);
        if (!draft) break;
        let tag = tagDrafts.get(edit.tagId);
        if (!tag) {
          const name = cleanTagName(edit.name ?? "");
          if (!name) break;
          const same = findTagByName([...tagDrafts.values()].map((entry) => entry.row), name);
          tag = same ? tagDrafts.get(same.id) : undefined;
          if (!tag) {
            tag = { row: { id: edit.tagId, name, pinned: false, usedAt: now, createdAt: now, updatedAt: now }, changed: true };
            tagDrafts.set(edit.tagId, tag);
          }
        }
        tag.row = { ...tag.row, usedAt: now, updatedAt: now };
        tag.changed = true;
        if (draft.tagIds.includes(tag.row.id)) break;
        draft.tagIds = [...draft.tagIds, tag.row.id];
        draft.tagsChanged = true;
        break;
      }
      case "untag": {
        const draft = drafts.get(edit.id);
        if (!draft?.tagIds.includes(edit.tagId)) break;
        draft.tagIds = draft.tagIds.filter((id) => id !== edit.tagId);
        draft.tagsChanged = true;
        break;
      }
      case "createTag": {
        const name = cleanTagName(edit.name);
        if (!name || tagDrafts.has(edit.tagId) || findTagByName([...tagDrafts.values()].map((entry) => entry.row), name)) break;
        tagDrafts.set(edit.tagId, { row: { id: edit.tagId, name, pinned: false, usedAt: null, createdAt: now, updatedAt: now }, changed: true });
        goneTags.delete(edit.tagId);
        break;
      }
      case "renameTag": {
        const tag = tagDrafts.get(edit.tagId);
        const name = cleanTagName(edit.name);
        if (!tag || !name || name === tag.row.name) break;
        const same = findTagByName(
          [...tagDrafts.values()].map((entry) => entry.row).filter((row) => row.id !== edit.tagId),
          name
        );
        const into = same ? tagDrafts.get(same.id) : undefined;
        if (!into) {
          tag.row = { ...tag.row, name, updatedAt: now };
          tag.changed = true;
          break;
        }
        // A merge: the tag already holding the name keeps it and takes over the renamed tag's playlists.
        into.row = {
          ...into.row,
          pinned: into.row.pinned || tag.row.pinned,
          usedAt: into.row.usedAt === null || tag.row.usedAt === null ? (into.row.usedAt ?? tag.row.usedAt) : Math.max(into.row.usedAt, tag.row.usedAt),
          updatedAt: now,
        };
        into.changed = true;
        for (const draft of drafts.values()) {
          if (!draft.tagIds.includes(edit.tagId)) continue;
          draft.tagIds = [...new Set(draft.tagIds.map((id) => (id === edit.tagId ? into.row.id : id)))];
          draft.tagsChanged = true;
        }
        tagDrafts.delete(edit.tagId);
        goneTags.add(edit.tagId);
        break;
      }
      case "deleteTag": {
        if (!tagDrafts.has(edit.tagId)) break;
        for (const draft of drafts.values()) {
          if (!draft.tagIds.includes(edit.tagId)) continue;
          draft.tagIds = draft.tagIds.filter((id) => id !== edit.tagId);
          draft.tagsChanged = true;
        }
        tagDrafts.delete(edit.tagId);
        goneTags.add(edit.tagId);
        break;
      }
      case "pinTag": {
        const tag = tagDrafts.get(edit.tagId);
        if (!tag || tag.row.pinned === edit.pinned) break;
        tag.row = { ...tag.row, pinned: edit.pinned, updatedAt: now };
        tag.changed = true;
        break;
      }
      case "useTag": {
        for (const tagId of edit.tagIds) {
          const tag = tagDrafts.get(tagId);
          if (!tag) continue;
          tag.row = { ...tag.row, usedAt: now, updatedAt: now };
          tag.changed = true;
        }
        break;
      }
    }
  }

  const createdAt = new Date(now).toISOString();
  const meta = () => ({ id: context.newId(), createdAt });
  const ops: ParrotLibraryOp[] = [];
  for (const id of deleted) {
    ops.push(createParrotOp("playlist.delete", { id }, meta()));
    // playlist.delete leaves playlist_tags alone: that table exists only from schema 12 on.
    if (carried.has(id)) ops.push(createParrotOp("playlist_tags.set", { playlistId: id, tagIds: [] }, meta()));
    // Nor playlist_filters, which exists only from schema 14 on.
    if (library.playlists.some((playlist) => playlist.id === id && playlist.filters)) ops.push(createParrotOp("playlist_filters.set", { playlistId: id, filters: null }, meta()));
  }
  for (const tag of tagDrafts.values()) if (tag.changed) ops.push(createParrotOp("tag.upsert", tag.row, meta()));
  for (const draft of drafts.values()) {
    if (draft.rowChanged) ops.push(createParrotOp("playlist.upsert", draft.row, meta()));
    if (draft.tracksChanged) ops.push(createParrotOp("playlist_tracks.set", { playlistId: draft.row.id, trackIds: draft.trackIds }, meta()));
    if (draft.filtersChanged && draft.filters) ops.push(createParrotOp("playlist_filters.set", { playlistId: draft.row.id, filters: encodeParrotPlaylistFilters(draft.filters) }, meta()));
    if (draft.tagsChanged) ops.push(createParrotOp("playlist_tags.set", { playlistId: draft.row.id, tagIds: draft.tagIds.filter((id) => tagDrafts.has(id)) }, meta()));
  }
  for (const tagId of goneTags) if (library.tags.some((tag) => tag.id === tagId)) ops.push(createParrotOp("tag.delete", { id: tagId }, meta()));
  return scopeParrotOps(context.scope ?? MAIN_VIEWING_SCOPE, ops);
};

/** The playlists and tags as they will be after `edits`, for showing a change before the save finishes. */
export const applyPlaylistEditsLocally = (library: Readonly<ParrotPlaylistLibrary>, edits: readonly ParrotPlaylistEdit[], now: number): ParrotPlaylistLibrary => {
  const ops = parrotPlaylistEditOps(library, edits, { now, newId: () => "local" });
  const rows = new Map<string, { row: ParrotPlaylistRow; trackIds: string[]; filters?: string }>(
    library.playlists.map((playlist) => [
      playlist.id,
      {
        row: { id: playlist.id, name: playlist.name, createdAt: playlist.createdAt, updatedAt: playlist.updatedAt },
        trackIds: playlist.trackIds,
        filters: playlist.filters && encodeParrotPlaylistFilters(playlist.filters),
      },
    ])
  );
  const tagRows = new Map<string, TagRow>(library.tags.map(({ playlistIds: _carriers, ...row }) => [row.id, row]));
  const carriers = new Map<string, Set<string>>();
  for (const tag of library.tags) for (const playlistId of tag.playlistIds) carriers.set(playlistId, new Set([...(carriers.get(playlistId) ?? []), tag.id]));
  for (const op of ops) {
    if (op.type === "playlist.delete") rows.delete(op.payload.id);
    else if (op.type === "playlist.upsert") rows.set(op.payload.id, { ...rows.get(op.payload.id), row: op.payload, trackIds: rows.get(op.payload.id)?.trackIds ?? [] });
    else if (op.type === "playlist_tracks.set") {
      const entry = rows.get(op.payload.playlistId);
      if (entry) entry.trackIds = op.payload.trackIds;
    } else if (op.type === "playlist_filters.set") {
      const entry = rows.get(op.payload.playlistId);
      if (entry) entry.filters = op.payload.filters ?? undefined;
    } else if (op.type === "tag.upsert") tagRows.set(op.payload.id, op.payload);
    else if (op.type === "tag.delete") {
      tagRows.delete(op.payload.id);
      for (const set of carriers.values()) set.delete(op.payload.id);
    } else if (op.type === "playlist_tags.set") carriers.set(op.payload.playlistId, new Set(op.payload.tagIds));
  }
  const list = [...rows.values()];
  const playlists = buildParrotPlaylists(
    list.map((entry) => entry.row),
    list.flatMap((entry) => entry.trackIds.map((trackId) => ({ playlistId: entry.row.id, trackId }))),
    list.flatMap((entry) => (entry.filters ? [{ playlistId: entry.row.id, filters: entry.filters }] : []))
  );
  const tags = buildParrotTags(
    [...tagRows.values()],
    [...carriers.entries()].flatMap(([playlistId, tagIds]) => [...tagIds].map((tagId) => ({ playlistId, tagId }))),
    new Set(rows.keys())
  );
  return { playlists, tags };
};
