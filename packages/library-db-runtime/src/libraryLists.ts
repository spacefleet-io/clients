import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { CATALOG_ID_SOURCES } from "@space/library-db-definition/legacyFormat";
import {
  appSettings,
  mediaEpisodes,
  mediaExternalIds,
  mediaGenres,
  mediaItems,
  playlistItems,
  playlists,
} from "@space/library-db-definition/schema";
import {
  collectMediaProgress,
  EPISODE_RESUME_KEY_PREFIX,
  isMainScope,
  isResumeSpotKey,
  listProfilePlaylists,
  MAIN_VIEWING_SCOPE,
  scopedMediaProgressKey,
  scopedPlaylistKey,
  type MediaProgress,
  type ProfilePlaylist,
  type ViewingScope,
} from "@space/shared/profileViewing";
import { isLocalizedTextKey } from "@space/shared/localizedTexts";
import { airDateToday, showEpisodeTotal, showWatchedPct, type EpisodeAirInfo } from "@space/shared/showProgress";
import { TRACK_PREFS_KEY_PREFIX } from "@space/shared/trackPrefs";
import type { MediaRow, MediaType, PlaylistRow } from "@space/shared/libraryTypes";
import type { MainSqliteDatabase } from "./db";

export const mapMediaRows = (
  rows: any[],
  catalogIdById: ReadonlyMap<string, number>,
  genresById: Map<string, number[]>
): MediaRow[] =>
  rows.map((row) => {
    const id = String(row.id);
    return {
      id,
      type: (row.type === "tv" ? "tv" : "movie") as MediaType,
      catalogId: catalogIdById.get(id) ?? null,
      title: String(row.title),
      originalTitle: row.originalTitle ? String(row.originalTitle) : null,
      originalLanguage: row.originalLanguage ? String(row.originalLanguage) : null,
      overview: row.overview ? String(row.overview) : null,
      year: row.year ? String(row.year) : null,
      rating: typeof row.rating === "number" ? row.rating : row.rating ? Number(row.rating) : null,
      posterPath: row.posterPath ? String(row.posterPath) : null,
      backdropPath: row.backdropPath ? String(row.backdropPath) : null,
      genres: genresById.get(id) ?? [],
      addedAt: String(row.addedAt),
      updatedAt: String(row.updatedAt),
      hasFiles: Number(row.hasFiles) === 1,
      progressPct: Number.isFinite(Number(row.progressPct)) ? Number(row.progressPct) : 0,
      lastWatchedAt: row.lastWatchedAt ? String(row.lastWatchedAt) : null,
      totalEpisodes: Number.isFinite(Number(row.totalEpisodes)) ? Number(row.totalEpisodes) : null,
      episodeCount: Number.isFinite(Number(row.episodeCount)) ? Number(row.episodeCount) : 0,
    };
  });

export type TvProgressState = {
  /** Number(media_items.total_episodes): the catalog's count, used when the episode list has no air dates (LIB-PROG-01). */
  configuredTotalEpisodes: number;
  /** Season and air date of every listed episode: the show's total is its aired regular episodes. */
  episodes: EpisodeAirInfo[];
  /** Season of each episode's resume key: specials never count. */
  seasonByKey: Map<string, number>;
  /** Parsable episode_resume_v1 values of the show's episodes by setting key, in table order; `seq` feeds the next save's seq (PLAY-RESUME-03). */
  resume: Map<string, { progressPct: number; updatedAt: string | null; seq: number | null }>;
};

export type ScopedPlaylist = PlaylistRow & { items: ProfilePlaylist["items"] };

/**
 * The lists every screen paints from (titles, playlists, settings), read for one viewing profile. Shared by the open
 * library (`LibraryDb`) and by the Home part a new computer shows first (`homePart.ts`, LIB-SYNC-29), so both paint
 * the same rows.
 */
export abstract class LibraryLists {
  /** Where viewing state reads and writes go (main = the library's own storage). */
  protected viewingScope: ViewingScope = MAIN_VIEWING_SCOPE;

  protected abstract get core(): MainSqliteDatabase;
  protected abstract get metadata(): MainSqliteDatabase;

  /** A show's aggregate inputs in the active profile (null = no episodes). */
  protected tvProgressStateOf(mediaId: string): TvProgressState | null {
    return this.loadTvProgressState(mediaId, this.viewingScope.prefix);
  }

  listMedia(type?: MediaType) {
    const baseQuery = this.core
      .select({
        id: mediaItems.id,
        type: mediaItems.type,
        title: mediaItems.title,
        originalTitle: mediaItems.originalTitle,
        originalLanguage: mediaItems.originalLanguage,
        overview: mediaItems.overview,
        year: mediaItems.year,
        rating: mediaItems.rating,
        posterPath: mediaItems.posterPath,
        backdropPath: mediaItems.backdropPath,
        addedAt: mediaItems.addedAt,
        updatedAt: mediaItems.updatedAt,
        hasFiles: mediaItems.hasFiles,
        progressPct: mediaItems.progressPct,
        lastWatchedAt: mediaItems.lastWatchedAt,
        totalEpisodes: mediaItems.totalEpisodes,
        episodeCount: sql<number>`COALESCE(${mediaItems.totalEpisodes}, 0)`.as("episodeCount"),
      })
      .from(mediaItems);
    const query = type ? baseQuery.where(eq(mediaItems.type, type)) : baseQuery;

    const rows = query.orderBy(desc(mediaItems.addedAt)).all();
    const ownProgress = this.readScopedMediaProgress();
    rows.forEach((row) => {
      if (ownProgress) this.overlayOwnProgress(row, ownProgress);
      if (String(row.type) !== "tv") return;
      const aggregate = this.getTvProgressAggregate(String(row.id));
      if (!aggregate) return;
      row.progressPct = aggregate.progressPct;
      if (aggregate.lastWatchedAt) {
        row.lastWatchedAt = aggregate.lastWatchedAt;
      }
    });
    const mediaIds = rows.map((row) => String(row.id));
    const genresById = this.loadMediaGenres(mediaIds);
    const catalogIdById = this.loadMediaCatalogIds(mediaIds);
    return mapMediaRows(rows, catalogIdById, genresById);
  }

  /**
   * A non-main profile sees its own progress on every title, never the main profile's: a title it never started
   * reads as not started (as `overlayProfileProgress` on phone/TV). A show's watched % is then recomputed from the
   * profile's own episode resume points by the caller.
   */
  protected overlayOwnProgress(
    row: { id: unknown; progressPct: number | null; lastWatchedAt: string | null },
    ownProgress: ReadonlyMap<string, MediaProgress>
  ) {
    const own = ownProgress.get(String(row.id));
    row.progressPct = own?.progressPct ?? 0;
    row.lastWatchedAt = own?.lastWatchedAt ?? null;
  }

  protected loadMediaGenres(mediaIds: string[]) {
    const map = new Map<string, number[]>();
    if (!mediaIds.length) return map;
    const rows = this.core
      .select({ mediaId: mediaGenres.mediaId, genreId: mediaGenres.genreId })
      .from(mediaGenres)
      .where(inArray(mediaGenres.mediaId, mediaIds))
      .all();
    rows.forEach((row) => {
      const id = String(row.mediaId);
      const next = map.get(id) ?? [];
      const genreId = Number(row.genreId);
      if (Number.isFinite(genreId)) next.push(genreId);
      map.set(id, next);
    });
    return map;
  }

  protected loadMediaCatalogIds(mediaIds: string[]) {
    const map = new Map<string, number>();
    if (!mediaIds.length) return map;
    const rows = this.core
      .select({ mediaId: mediaExternalIds.mediaId, externalId: mediaExternalIds.externalId })
      .from(mediaExternalIds)
      .where(and(inArray(mediaExternalIds.mediaId, mediaIds), inArray(mediaExternalIds.source, CATALOG_ID_SOURCES)))
      .all();
    rows.forEach((row) => {
      const value = Number(row.externalId);
      if (Number.isFinite(value)) map.set(String(row.mediaId), value);
    });
    return map;
  }

  protected readSettingRows(prefix: string): Array<{ key: string; value: string | null }> {
    return this.core
      .select({ key: appSettings.key, value: appSettings.value })
      .from(appSettings)
      .where(prefix ? sql`${appSettings.key} LIKE ${`${prefix}%`}` : undefined)
      .all()
      .map((row) => ({ key: String(row.key), value: row.value === null ? null : String(row.value) }));
  }

  protected readScopedMediaProgress(): Map<string, MediaProgress> | null {
    const scope = this.viewingScope;
    if (isMainScope(scope)) return null;
    return collectMediaProgress(scope, this.readSettingRows(scopedMediaProgressKey(scope, "")));
  }

  protected readScopedPlaylists(): ScopedPlaylist[] | null {
    const scope = this.viewingScope;
    if (isMainScope(scope)) return null;
    const liveMedia = new Set(
      this.core
        .select({ id: mediaItems.id })
        .from(mediaItems)
        .all()
        .map((row) => String(row.id))
    );
    // Entries of a title deleted before the cleanup reached this device are not shown (mobile does the same).
    return listProfilePlaylists(scope, this.readSettingRows(scopedPlaylistKey(scope, ""))).map((playlist) => ({
      ...playlist,
      items: playlist.items.filter((item) => liveMedia.has(item.mediaId)),
    }));
  }

  protected parseEpisodeResumeSetting(raw: string | null | undefined) {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { progressPct?: number; updatedAt?: string; seq?: unknown };
      const value = Number(parsed.progressPct);
      if (!Number.isFinite(value)) return null;
      return {
        progressPct: Math.max(0, Math.min(100, value)),
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
        seq: typeof parsed.seq === "number" && Number.isFinite(parsed.seq) ? parsed.seq : null,
      };
    } catch {
      return null;
    }
  }

  protected loadTvProgressState(mediaId: string, scopePrefix: string): TvProgressState | null {
    const mediaRow = this.core
      .select({ totalEpisodes: mediaItems.totalEpisodes })
      .from(mediaItems)
      .where(eq(mediaItems.id, mediaId))
      .limit(1)
      .all()[0];
    const episodeRows = this.metadata
      .select({ id: mediaEpisodes.id, seasonNumber: mediaEpisodes.seasonNumber, airDate: mediaEpisodes.airDate })
      .from(mediaEpisodes)
      .where(eq(mediaEpisodes.mediaId, mediaId))
      .all();
    if (episodeRows.length === 0) return null;
    const settingKeys = episodeRows.map((row) => `${scopePrefix}${EPISODE_RESUME_KEY_PREFIX}${String(row.id)}`);
    const settingRows = this.core
      .select({ key: appSettings.key, value: appSettings.value })
      .from(appSettings)
      .where(inArray(appSettings.key, settingKeys))
      .all();
    const resume: TvProgressState["resume"] = new Map();
    for (const row of settingRows) {
      const parsed = this.parseEpisodeResumeSetting(row.value ? String(row.value) : null);
      if (parsed) resume.set(String(row.key), parsed);
    }
    const episodes = episodeRows.map((row) => ({ seasonNumber: Number(row.seasonNumber), airDate: row.airDate ? String(row.airDate) : null }));
    const seasonByKey = new Map(episodeRows.map((row, index) => [settingKeys[index], episodes[index].seasonNumber]));
    return { configuredTotalEpisodes: Number(mediaRow?.totalEpisodes), episodes, seasonByKey, resume };
  }

  protected getTvProgressAggregate(mediaId: string) {
    const state = this.tvProgressStateOf(mediaId);
    if (state === null) return null;
    // LIB-PROG-01: out of every aired regular episode, never the episodes that happen to be in the vault.
    const total = showEpisodeTotal({ episodes: state.episodes, totalEpisodes: state.configuredTotalEpisodes, today: airDateToday() });
    if (!total) return null;
    let latestWatchedAt: string | null = null;
    const watched: { seasonNumber: number; progressPct: number }[] = [];
    for (const [key, parsed] of state.resume) {
      watched.push({ seasonNumber: state.seasonByKey.get(key) ?? 0, progressPct: parsed.progressPct });
      if (parsed.updatedAt && (!latestWatchedAt || parsed.updatedAt > latestWatchedAt)) {
        latestWatchedAt = parsed.updatedAt;
      }
    }
    const progressPct = showWatchedPct(watched, total.total);
    return { progressPct, lastWatchedAt: latestWatchedAt };
  }

  listPlaylists(): PlaylistRow[] {
    const ownPlaylists = this.readScopedPlaylists();
    if (ownPlaylists) return ownPlaylists.map(({ items: _items, ...row }) => row);
    const rows = this.core
      .select({ id: playlists.id, name: playlists.name, slug: playlists.slug, isSystem: playlists.isSystem, createdAt: playlists.createdAt })
      .from(playlists)
      .orderBy(desc(playlists.isSystem), asc(playlists.name))
      .all();
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      slug: row.slug ? String(row.slug) : null,
      isSystem: Boolean(row.isSystem),
      createdAt: String(row.createdAt),
    }));
  }

  protected listPlaylistItemsMap(): Record<string, string[]> {
    const ownPlaylists = this.readScopedPlaylists();
    if (ownPlaylists) {
      // Newest first, like the main profile's `added_at DESC`.
      return Object.fromEntries(ownPlaylists.map((playlist) => [playlist.id, playlist.items.map((item) => item.mediaId).reverse()]));
    }
    const rows = this.core
      .select({ playlistId: playlistItems.playlistId, mediaId: playlistItems.mediaId })
      .from(playlistItems)
      .orderBy(desc(playlistItems.addedAt))
      .all();
    const map: Record<string, string[]> = {};
    rows.forEach((row) => {
      const playlistId = String(row.playlistId);
      if (!map[playlistId]) {
        map[playlistId] = [];
      }
      map[playlistId].push(String(row.mediaId));
    });
    return map;
  }

  /**
   * Every setting, as the active profile sees them: for a non-main profile the main profile's resume points and
   * track choices give way to the profile's own, at the same plain keys (`episode_resume_v1:<id>`,
   * `track_prefs_v1:<id>`), so every reader of those keys follows the active profile. Its `p:` rows stay listed.
   * Kept per-language texts (`localized_text_v1:`, LIB-LANG-02) are left out: one row per title and language,
   * read one at a time with `getSetting`, never through the snapshot.
   */
  protected listSettingsMap(): Record<string, { value: string; updatedAt: string }> {
    const rows = this.core
      .select({ key: appSettings.key, value: appSettings.value, updatedAt: appSettings.updatedAt })
      .from(appSettings)
      .all();
    const map: Record<string, { value: string; updatedAt: string }> = {};
    const scope = this.viewingScope;
    const ownView = !isMainScope(scope);
    const isViewingKey = (key: string) => isResumeSpotKey(key) || key.startsWith(TRACK_PREFS_KEY_PREFIX);
    const own: Array<[string, { value: string; updatedAt: string }]> = [];
    rows.forEach((row) => {
      const key = String(row.key);
      if (isLocalizedTextKey(key)) return;
      const entry = { value: String(row.value), updatedAt: String(row.updatedAt) };
      if (ownView && isViewingKey(key)) return;
      map[key] = entry;
      if (!ownView || !key.startsWith(scope.prefix)) return;
      const bare = key.slice(scope.prefix.length);
      // "" = deleted: absent at the plain key, like a key never written.
      if (isViewingKey(bare) && entry.value !== "") own.push([bare, entry]);
    });
    for (const [key, entry] of own) map[key] = entry;
    return map;
  }
}
