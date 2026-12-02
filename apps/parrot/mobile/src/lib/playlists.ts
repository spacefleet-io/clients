// The library's playlists on the phone (Playlists tab and chip): the SQL that reads the snapshot's `playlists` and
// `playlist_tracks` tables; lib/library lists them with the shared `@space/parrot-core` helpers (Liked songs always
// first). Edits (heart, new, add, remove, rename, delete) go through state/playlistEditor and lib/saveEdits.
import { isLikedPlaylist } from "@space/parrot-core";

export { isLikedPlaylist };

export const PLAYLIST_TABLE_SQL = "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'playlists'";

/** One playlist's songs in its own order (parameter: playlist id), with each song's album title. */
export const PLAYLIST_SONGS_SQL = `SELECT t.id AS id, t.album_id AS albumId, t.disc AS disc, t.number AS number, t.title AS title,
       COALESCE(ar.name, '') AS artistName, COALESCE(t.artist_id, '') AS artistId, t.duration_ms AS durationMs,
       COALESCE(al.title, '') AS albumTitle
  FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
  LEFT JOIN artists ar ON ar.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id
 WHERE pt.playlist_id = ?
 ORDER BY pt.position`;
