// Playlists and Liked songs (PAR-PL-01..05), the logic every Parrot surface shares: reading them out of the decrypted
// library (plain SQL, like ./queries) and turning the user's edits into library ops. An edit names what the user
// meant ("add these songs", "like this song"), not the rows it produced, so a save that lost a race against another
// device rebuilds its ops on the newer library and keeps both devices' changes (PAR-PL-03).
import { buildParrotOpStatements, createParrotOp, type ParrotLibraryOp, type TagRow } from "@space/parrot-library-db-definition/ops";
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

export type ParrotPlaylistRow = { id: string; name: string; createdAt: number; updatedAt: number };
export type ParrotPlaylistTrackRow = { playlistId: string; trackId: string };

/** A playlist with its songs in order; a song may be in it more than once. */
export type ParrotPlaylist = ParrotPlaylistRow & { trackIds: string[]; trackCount: number };

export const isLikedPlaylist = (id: string) => id === PARROT_LIKED_PLAYLIST_ID;

/** Liked songs first, then the others by name, then oldest first. */
export const buildParrotPlaylists = (rows: readonly ParrotPlaylistRow[], trackRows: readonly ParrotPlaylistTrackRow[]): ParrotPlaylist[] => {
  const songs = new Map<string, string[]>();
  for (const row of trackRows) {
    const list = songs.get(row.playlistId);
    if (list) list.push(row.trackId);
    else songs.set(row.playlistId, [row.trackId]);
  }
  return rows
    .map((row) => {
      const trackIds = songs.get(row.id) ?? [];
      return { id: row.id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt, trackIds, trackCount: trackIds.length };
    })
    .sort(
      (a, b) =>
        Number(isLikedPlaylist(b.id)) - Number(isLikedPlaylist(a.id)) ||
        a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) ||
        a.createdAt - b.createdAt
    );
};

/** The library's playlists, sorted, read through any SQLite client's `all` (node:sqlite, sql.js, the phone's). */
export const readParrotPlaylists = (all: <T>(sql: string) => T[]): ParrotPlaylist[] =>
  buildParrotPlaylists(all<ParrotPlaylistRow>(PLAYLISTS_SQL), all<ParrotPlaylistTrackRow>(PLAYLIST_TRACKS_SQL));

/** The playlists and their tags (PAR-PL-06): what the playlist edits are made against. */
export type ParrotPlaylistLibrary = { playlists: ParrotPlaylist[]; tags: ParrotTag[] };

/** The library's playlists and tags, read through any SQLite client's `all`; no tags below schema 12. */
export const readParrotPlaylistLibrary = (all: <T>(sql: string) => T[]): ParrotPlaylistLibrary => {
  const playlists = readParrotPlaylists(all);
  return { playlists, tags: readParrotTags(all, playlists) };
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
  | { kind: "create"; id: string; name: string; trackIds?: string[] }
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
  /** Takes a tag off a playlist; a tag no playlist carries any more is deleted. */
  | { kind: "untag"; id: string; tagId: string }
  | { kind: "pinTag"; tagId: string; pinned: boolean }
  /** Tags picked as a filter: they move up the chip line. */
  | { kind: "useTag"; tagIds: string[] };

/** The edit "＋ Tag" makes for a typed name: the existing tag of that name, or a new one with a fresh id. */
export const newTagEdit = (playlistId: string, name: string, tags: readonly Pick<ParrotTag, "id" | "name">[], newId: () => string): Extract<ParrotPlaylistEdit, { kind: "tag" }> => {
  const existing = findTagByName(tags, name);
  return existing ? { kind: "tag", id: playlistId, tagId: existing.id } : { kind: "tag", id: playlistId, tagId: newId(), name: cleanTagName(name) };
};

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

export type ParrotPlaylistEditContext = { now: number; newId: () => string };

type Draft = { row: ParrotPlaylistRow; trackIds: string[]; tagIds: string[]; rowChanged: boolean; tracksChanged: boolean; tagsChanged: boolean };
type TagDraft = { row: TagRow; changed: boolean };

/**
 * The ops that make `edits` true on a library holding `library`'s playlists and tags. An edit whose playlist no longer
 * exists (another device deleted it) is dropped, as is a rename or delete of Liked songs and an empty name. Only an edit
 * that uses tags makes a tag op, so a library whose playlists are never tagged stays at its schema (API-VER-01).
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
        rowChanged: false,
        tracksChanged: false,
        tagsChanged: false,
      },
    ])
  );
  const tagDrafts = new Map<string, TagDraft>(
    library.tags.map(({ playlistIds: _carriers, ...row }) => [row.id, { row, changed: false }])
  );
  // Tags taken off a playlist (or whose playlist went): deleted at the end when no playlist carries them any more.
  const released = new Set<string>();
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
        const trackIds = [...(edit.trackIds ?? [])];
        drafts.set(edit.id, { row: { id: edit.id, name, createdAt: now, updatedAt: now }, trackIds, tagIds: [], rowChanged: true, tracksChanged: trackIds.length > 0, tagsChanged: false });
        deleted.delete(edit.id);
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
        for (const tagId of draft.tagIds) released.add(tagId);
        drafts.delete(edit.id);
        deleted.add(edit.id);
        break;
      }
      case "add": {
        const draft = isLikedPlaylist(edit.id) ? liked() : drafts.get(edit.id);
        if (!draft || edit.trackIds.length === 0) break;
        draft.trackIds.push(...edit.trackIds);
        touch(draft, true);
        break;
      }
      case "remove": {
        const draft = drafts.get(edit.id);
        if (!draft) break;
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
        released.add(edit.tagId);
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
  const stillCarried = new Set([...drafts.values()].flatMap((draft) => draft.tagIds));
  const goneTags = [...released].filter((tagId) => !stillCarried.has(tagId));
  for (const tagId of goneTags) tagDrafts.delete(tagId);

  const createdAt = new Date(now).toISOString();
  const meta = () => ({ id: context.newId(), createdAt });
  const ops: ParrotLibraryOp[] = [];
  for (const id of deleted) {
    ops.push(createParrotOp("playlist.delete", { id }, meta()));
    // playlist.delete leaves playlist_tags alone: that table exists only from schema 12 on.
    if (carried.has(id)) ops.push(createParrotOp("playlist_tags.set", { playlistId: id, tagIds: [] }, meta()));
  }
  for (const tag of tagDrafts.values()) if (tag.changed) ops.push(createParrotOp("tag.upsert", tag.row, meta()));
  for (const draft of drafts.values()) {
    if (draft.rowChanged) ops.push(createParrotOp("playlist.upsert", draft.row, meta()));
    if (draft.tracksChanged) ops.push(createParrotOp("playlist_tracks.set", { playlistId: draft.row.id, trackIds: draft.trackIds }, meta()));
    if (draft.tagsChanged) ops.push(createParrotOp("playlist_tags.set", { playlistId: draft.row.id, tagIds: draft.tagIds.filter((id) => tagDrafts.has(id)) }, meta()));
  }
  for (const tagId of goneTags) if (library.tags.some((tag) => tag.id === tagId)) ops.push(createParrotOp("tag.delete", { id: tagId }, meta()));
  return ops;
};

/** The playlists and tags as they will be after `edits`, for showing a change before the save finishes. */
export const applyPlaylistEditsLocally = (library: Readonly<ParrotPlaylistLibrary>, edits: readonly ParrotPlaylistEdit[], now: number): ParrotPlaylistLibrary => {
  const ops = parrotPlaylistEditOps(library, edits, { now, newId: () => "local" });
  const rows = new Map(library.playlists.map((playlist) => [playlist.id, { row: { id: playlist.id, name: playlist.name, createdAt: playlist.createdAt, updatedAt: playlist.updatedAt }, trackIds: playlist.trackIds }]));
  const tagRows = new Map<string, TagRow>(library.tags.map(({ playlistIds: _carriers, ...row }) => [row.id, row]));
  const carriers = new Map<string, Set<string>>();
  for (const tag of library.tags) for (const playlistId of tag.playlistIds) carriers.set(playlistId, new Set([...(carriers.get(playlistId) ?? []), tag.id]));
  for (const op of ops) {
    if (op.type === "playlist.delete") rows.delete(op.payload.id);
    else if (op.type === "playlist.upsert") rows.set(op.payload.id, { row: op.payload, trackIds: rows.get(op.payload.id)?.trackIds ?? [] });
    else if (op.type === "playlist_tracks.set") {
      const entry = rows.get(op.payload.playlistId);
      if (entry) entry.trackIds = op.payload.trackIds;
    } else if (op.type === "tag.upsert") tagRows.set(op.payload.id, op.payload);
    else if (op.type === "tag.delete") {
      tagRows.delete(op.payload.id);
      for (const set of carriers.values()) set.delete(op.payload.id);
    } else if (op.type === "playlist_tags.set") carriers.set(op.payload.playlistId, new Set(op.payload.tagIds));
  }
  const list = [...rows.values()];
  const playlists = buildParrotPlaylists(
    list.map((entry) => entry.row),
    list.flatMap((entry) => entry.trackIds.map((trackId) => ({ playlistId: entry.row.id, trackId })))
  );
  const tags = buildParrotTags(
    [...tagRows.values()],
    [...carriers.entries()].flatMap(([playlistId, tagIds]) => [...tagIds].map((tagId) => ({ playlistId, tagId }))),
    new Set(rows.keys())
  );
  return { playlists, tags };
};
