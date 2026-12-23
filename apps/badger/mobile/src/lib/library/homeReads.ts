/**
 * The list reads Home is drawn from, over any database holding the core tables: the open library's core file, or the
 * library's Home part (LIB-SYNC-29). `scope` is the profile whose progress and playlists are read.
 */
import type { SQLiteDatabase } from "react-native-sqlite-storage";
import { CATALOG_ID_SOURCES_SQL } from "@space/library-db-definition/legacyFormat";
import {
  collectMediaProgress,
  defaultProfilePlaylist,
  isMainScope,
  listProfilePlaylists,
  overlayProfileProgress,
  parseProfilePlaylist,
  scopedPlaylistKey,
  type ViewingScope,
} from "@space/shared/profileViewing";
import type { MediaRow, MediaType, PlaylistRow } from "@space/shared/libraryTypes";
import { TITLE_SETTINGS_QUERY, TITLE_SETTINGS_QUERY_ARGS, titleSettingsFromRows, type LibraryTitleSettings } from "../titleSettings";
import { queryAll } from "./sqlRows";

type SettingRow = { key: string; value: string | null };

/** Every `app_settings` row of a non-main profile (its `p:<id>:` keys). The LIKE is a superset; callers match exactly. */
export const readScopedSettings = (db: SQLiteDatabase, scope: ViewingScope) =>
  queryAll<SettingRow>(db, "SELECT key, value FROM app_settings WHERE key LIKE ?;", [`${scope.prefix}%`]);

export const readTitleSettingRows = async (db: SQLiteDatabase): Promise<LibraryTitleSettings> =>
  titleSettingsFromRows(await queryAll<SettingRow>(db, TITLE_SETTINGS_QUERY, TITLE_SETTINGS_QUERY_ARGS));

export const readProfilePlaylist = async (db: SQLiteDatabase, scope: ViewingScope, playlistId: string) => {
  const rows = await queryAll<{ value: string | null }>(db, "SELECT value FROM app_settings WHERE key = ?;", [
    scopedPlaylistKey(scope, playlistId),
  ]);
  const stored = rows[0]?.value;
  // A row that is present but "" was deleted; only a never-written favorites/watchlist falls back to its default.
  if (stored === "") return null;
  return parseProfilePlaylist(stored) ?? defaultProfilePlaylist(playlistId, new Date().toISOString());
};

/** Every title's Home and Library row, with the given profile's own progress. */
export const readMediaRows = async (db: SQLiteDatabase, scope: ViewingScope) => {
  const rows = await queryAll<{
    id: string;
    type: string;
    title: string;
    original_title: string | null;
    original_language: string | null;
    overview: string | null;
    year: string | null;
    rating: number | null;
    poster_path: string | null;
    backdrop_path: string | null;
    added_at: string;
    updated_at: string;
    has_files: number;
    progress_pct: number;
    last_watched_at: string | null;
    total_episodes: number | null;
    genre_ids: string | null;
    catalog_id: string | null;
  }>(
    db,
    `SELECT m.*,
      GROUP_CONCAT(DISTINCT g.genre_id) AS genre_ids,
      MAX(e.external_id) AS catalog_id
    FROM media_items m
    LEFT JOIN media_genres g ON g.media_id = m.id
    LEFT JOIN media_external_ids e ON e.media_id = m.id AND e.source IN (${CATALOG_ID_SOURCES_SQL})
    GROUP BY m.id
    ORDER BY m.updated_at DESC;`
  );
  const mapped = rows.map((row) => {
    const genres = row.genre_ids
      ? row.genre_ids.split(",").map(Number).filter(Number.isFinite)
      : [];
    const catalogIdValue = row.catalog_id === null ? Number.NaN : Number(row.catalog_id);
    const catalogId = Number.isFinite(catalogIdValue) ? catalogIdValue : null;
    return {
      id: String(row.id),
      type: (row.type === "tv" ? "tv" : "movie") as MediaType,
      catalogId,
      title: String(row.title),
      originalTitle: row.original_title ? String(row.original_title) : null,
      originalLanguage: row.original_language ? String(row.original_language) : null,
      overview: row.overview ? String(row.overview) : null,
      year: row.year ? String(row.year) : null,
      rating: typeof row.rating === "number" ? row.rating : row.rating ? Number(row.rating) : null,
      posterPath: row.poster_path ? String(row.poster_path) : null,
      backdropPath: row.backdrop_path ? String(row.backdrop_path) : null,
      genres,
      addedAt: String(row.added_at),
      updatedAt: String(row.updated_at),
      hasFiles: Number(row.has_files) === 1,
      progressPct: Number.isFinite(Number(row.progress_pct)) ? Number(row.progress_pct) : 0,
      lastWatchedAt: row.last_watched_at ? String(row.last_watched_at) : null,
      totalEpisodes: Number.isFinite(Number(row.total_episodes)) ? Number(row.total_episodes) : null,
      episodeCount: Number.isFinite(Number(row.total_episodes)) ? Number(row.total_episodes) : 0,
    } satisfies MediaRow;
  });
  if (isMainScope(scope)) return mapped;
  // ACCT-SQUAD-02: a non-main profile's progress replaces the main profile's (absent = not started).
  return overlayProfileProgress(mapped, collectMediaProgress(scope, await readScopedSettings(db, scope)));
};

export const readPlaylists = async (db: SQLiteDatabase, scope: ViewingScope) => {
  if (!isMainScope(scope)) {
    return listProfilePlaylists(scope, await readScopedSettings(db, scope)).map(({ items: _items, ...row }) => row);
  }
  const rows = await queryAll<{
    id: string;
    name: string;
    slug: string | null;
    is_system: number;
    created_at: string;
  }>(db, "SELECT * FROM playlists ORDER BY created_at ASC;");
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    slug: row.slug ? String(row.slug) : null,
    isSystem: Number(row.is_system) === 1,
    createdAt: String(row.created_at),
  }));
};

export const readPlaylistItems = async (db: SQLiteDatabase, scope: ViewingScope, playlistId: string) => {
  if (!isMainScope(scope)) {
    const playlist = await readProfilePlaylist(db, scope, playlistId);
    if (!playlist) return [];
    // A deleted title leaves every profile's playlists (LIB-OPS-02): drop items whose media is gone.
    const live = new Set(
      (await queryAll<{ id: string }>(db, "SELECT id FROM media_items;")).map((row) => String(row.id))
    );
    return playlist.items.map((item) => item.mediaId).filter((mediaId) => live.has(mediaId));
  }
  const rows = await queryAll<{ media_id: string }>(
    db,
    "SELECT media_id FROM playlist_items WHERE playlist_id = ? ORDER BY added_at ASC;",
    [playlistId]
  );
  return rows.map((row) => String(row.media_id));
};
