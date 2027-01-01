// "Save offline" (PAR-OFFL-01/02): the shared keeping loop (`createParrotKeeping` in `@space/parrot-core`, the
// desktop runs the same one) with the kept list in AsyncStorage and the songs in the phone's native download engine
// (`@space/mobile-media-proxy/downloads`, one download per kept song file, stored encrypted like Badger's, OFFL-FILE-03).
// The engine waits for Wi-Fi on its own: Parrot has no "Downloads over Wi-Fi only" switch yet, so it stays on, Badger's
// default (agent reading, approved by Main (2026-11-09)). Songs a library load finds missing (added later to a kept
// album or playlist) are handed over only while the phone is on Wi-Fi.
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createParrotKeeping,
  keptEntriesForParrotScope,
  keptTrackIds,
  ownedByParrotScope,
  parrotScopedId,
  parrotUnscopedId,
  type ChunkedFile,
  type KeepCopyChoice,
  type KeepLibrary,
  type KeptKind,
  type KeptStatus,
  type ParrotKeeping,
  type TrackFileRow,
} from "@space/parrot-core";
import { resolveGatewayCandidates } from "@space/mobile-media-proxy";
import {
  downloadNotificationLabels,
  downloadsNativeAvailable,
  EMPTY_DOWNLOADS_STATE,
  nativeConfigure,
  nativeEnqueue,
  nativeGetState,
  nativeGetStatus,
  nativeRemove,
  nativeResume,
  parseDownloadsState,
  subscribeNativeState,
  type DownloadItem,
  type DownloadsState,
} from "@space/mobile-media-proxy/downloads";
import { translate } from "@space/mobile-shell/i18n";
import { scopeLogger } from "@space/mobile-shell/logger";
import { followReportJob } from "@space/mobile-shell/report-job";
import { fileForDownload, fileLayouts, onLibraryChanged, readKeepLibrary } from "./library";
import { activeViewingScope, onActiveScopeChanged } from "./activeProfile";
import { parrotOfflineTrackIds, type OfflineManageRow } from "@space/shared/offlineManage";
import { isRecognisableStoredKey } from "@space/shared/storedNames";

const logger = scopeLogger("kept");
const log = (line: string) => logger.info(line);

const KEPT_KEY = "parrot.kept";
const APP_ID = "parrot";
/** See the header: the native engine waits for Wi-Fi before any download. */
const WIFI_ONLY = true;

/** The phone's connection as it is now: work nobody asked for never spends mobile data. */
export const phoneOnWifiOrCable = async (): Promise<boolean> => {
  const { networkType } = await nativeGetStatus();
  return networkType === "wifi" || networkType === "ethernet";
};

export const EMPTY_KEPT_STATUS: KeptStatus = Object.freeze({ entries: [], songs: [], downloading: false }) as KeptStatus;

let keeping: Promise<ParrotKeeping> | null = null;
let instance: ParrotKeeping | null = null;
let library: KeepLibrary | null = null;
/** The open library changed since `library` was read. */
let outdated = false;
let reading: Promise<void> | null = null;
/** The newest server version the phone was made to match. */
let matchedVersion = 0;
/** Counts sign-outs: a read that ends after one belongs to the account that left. */
let signOuts = 0;
let token: string | null = null;
let unsubscribeNative: (() => void) | null = null;
let native: DownloadsState = EMPTY_DOWNLOADS_STATE;
/** The kept list as the keeping loop holds it: the phone's, every profile's playlists under their stored ids (ACCT-SQUAD-03). */
let kept: KeptStatus = EMPTY_KEPT_STATUS;
/** The kept list as the active profile sees it: songs, albums and only its own playlists, by its ids (ACCT-SQUAD-02). */
let current: KeptStatus = EMPTY_KEPT_STATUS;
const listeners = new Set<() => void>();

const songItems = (): DownloadItem[] => native.items.filter((item) => item.kind === "song");

const publish = (status: KeptStatus) => {
  kept = status;
  current = status === EMPTY_KEPT_STATUS ? status : { ...status, entries: keptEntriesForParrotScope(activeViewingScope(), status.entries) };
  for (const listener of listeners) listener();
};

// Another profile became the active one: its own kept playlists show instead.
onActiveScopeChanged(() => publish(kept));

/** A kept playlist is kept under its stored id, the active profile's own one under its prefix. */
const keptId = (kind: KeptKind, id: string) => (kind === "playlist" ? parrotScopedId(activeViewingScope(), id) : id);

/**
 * The copy of a kept file the engine holds, as its `formatId`: the file id and its first chunk object. A file converted
 * to the split format since (PAR-FMT-01, by this phone or another device) names new objects, and the proxy reads the
 * phone's disk by object, so a copy of the old layout would no longer play offline. A copy handed over before this
 * carries the bare file id.
 */
const copyKey = (fileId: string, firstObjectKey: string) => `${fileId}#${firstObjectKey}`;

/**
 * The objects a complete copy was fetched under, when its file was only moved to neutral names since (PRIV-SRV-07): the
 * same pieces, so the copy still plays, read by those names. They are worked out from the first one, whose name ends in
 * the piece's number (`chunk-00000`, `split-<attempt>-00000`). Null for any other copy, and for a song cut in place
 * after PRIV-SRV-06: its pieces have random names, so its copy is fetched again.
 */
const namesBeforeMove = (item: DownloadItem, file: { sizeBytes: number; chunkCount: number }): string[] | null => {
  const first = item.formatId.slice(item.id.length + 1);
  if (item.status !== "completed" || !isRecognisableStoredKey(first) || !first.endsWith("-00000")) return null;
  if (item.estimatedBytes !== file.sizeBytes || item.totalObjects !== file.chunkCount) return null;
  return Array.from({ length: file.chunkCount }, (_, idx) => `${first.slice(0, -5)}${String(idx).padStart(5, "0")}`);
};

/** `file` as the phone holds it: a kept copy of a song moved since is read by the names it was fetched under. */
export const keptLayout = (file: ChunkedFile): ChunkedFile => {
  const item = native.items.find((candidate) => candidate.kind === "song" && candidate.id === file.id);
  if (!item || item.formatId === copyKey(file.id, file.chunks[0]?.objectKey ?? "")) return file;
  const names = namesBeforeMove(item, { sizeBytes: file.sizeBytes, chunkCount: file.chunks.length });
  return names ? { ...file, chunks: file.chunks.map((chunk, idx) => ({ ...chunk, objectKey: names[idx]! })) } : file;
};

/**
 * The engine's song copies whose file now has other pieces than the ones fetched: converted to the split format since,
 * or moved while the copy was still being fetched. A copy handed over before copy keys names no object: it only stays
 * while its file is stored whole under the names of that time.
 */
const staleCopies = async (): Promise<string[]> => {
  const items = songItems().filter((item) => item.status !== "failed");
  if (!items.length) return [];
  const layouts = await fileLayouts();
  return items
    .filter((item) => {
      const layout = layouts.get(item.id);
      if (!layout) return false;
      if (item.formatId === item.id) return !layout.whole || !isRecognisableStoredKey(layout.firstObjectKey);
      if (item.formatId === copyKey(item.id, layout.firstObjectKey)) return false;
      // Fetched whole, and split since into as many bytes: the size does not tell the two apart.
      const maybeCut = !layout.whole && layout.sizeBytes === layout.sourceSizeBytes && item.formatId.includes("/chunk-");
      return maybeCut || !namesBeforeMove(item, layout);
    })
    .map((item) => item.id);
};

/** Hands one song file to the native download queue, titled with the song for its notification. */
const enqueueSong = async (file: TrackFileRow) => {
  if (!token) throw new Error("NOT_SIGNED_IN");
  const { title, artistName, chunks } = await fileForDownload(file);
  if (chunks.length === 0) throw new Error("FILE_CHUNKS_MISSING");
  const gatewayCandidates = await resolveGatewayCandidates(token, null);
  await nativeEnqueue({
    id: file.id,
    mediaId: file.trackId,
    title: title || file.trackId,
    subtitle: artistName || null,
    kind: "song",
    seasonNumber: null,
    episodeNumber: null,
    quality: file.lossless ? "lossless" : `${file.bitrateKbps ?? 0}k`,
    formatId: copyKey(file.id, chunks[0]!.objectKey),
    codec: file.mime,
    estimatedBytes: file.sizeBytes,
    objects: [...new Set(chunks.map((chunk) => chunk.objectKey))].map((key): [string, number] => [key, 0]),
    gatewayCandidates,
  });
};

const createKeeping = () =>
  createParrotKeeping({
    storage: {
      read: () => AsyncStorage.getItem(KEPT_KEY),
      write: (text) => AsyncStorage.setItem(KEPT_KEY, text),
      remove: () => AsyncStorage.removeItem(KEPT_KEY),
    },
    files: {
      // A failed download is not on the phone: the next run hands it to the engine again.
      fileIds: () => songItems().filter((item) => item.status !== "failed").map((item) => item.id),
      completeIds: () => songItems().filter((item) => item.status === "completed").map((item) => item.id),
      mayDownload: async (byHand) => byHand || (await phoneOnWifiOrCable()),
      keep: async (file, cancelled) => {
        if (cancelled()) return false;
        await enqueueSong(file);
        log(`[kept] song ${file.trackId} handed to the download queue (${file.id}, ${file.sizeBytes} bytes)`);
        return true;
      },
      remove: (ids) => nativeRemove(ids).then(() => undefined),
      clear: async () => {
        const ids = songItems().map((item) => item.id);
        if (ids.length) await nativeRemove(ids);
      },
    },
    library: () => library,
    onChange: publish,
    log,
  });

const ready = (): Promise<ParrotKeeping> => {
  keeping ??= createKeeping().then(async (created) => {
    instance = created;
    publish(created.status());
    return created;
  });
  return keeping;
};

/**
 * Signed in (or the token or the language changed): hands the engine the token and the notification text, loads its
 * queue and resumes what was unfinished. Safe to call again.
 */
export const startKeeping = async (authToken: string): Promise<void> => {
  token = authToken;
  if (downloadsNativeAvailable()) {
    unsubscribeNative ??= subscribeNativeState((raw) => {
      native = parseDownloadsState(raw);
      void keeping?.then((created) => created.notify());
    });
    await nativeConfigure(authToken, APP_ID, WIFI_ONLY, downloadNotificationLabels(translate));
    native = await nativeGetState();
    if (native.items.some((item) => item.status !== "completed")) await nativeResume();
  }
  await ready();
};

const readLibrary = async (): Promise<void> => {
  const startedIn = signOuts;
  outdated = false;
  try {
    const read = await readKeepLibrary();
    if (startedIn === signOuts) library = read;
  } catch (error) {
    outdated = true;
    throw error;
  }
};

/** Resolves once `library` holds every change made so far to the open library. */
const libraryUpToDate = async (): Promise<void> => {
  while (reading || outdated) {
    reading ??= readLibrary().finally(() => {
      reading = null;
    });
    await reading;
  }
};

/** Before the user keeps something: a song added a moment ago must be known. A failed read keeps the library read before. */
const beforeKeeping = async (): Promise<ParrotKeeping> => {
  const created = await ready();
  await libraryUpToDate().catch((error: unknown) => log(`[kept] the library could not be read again: ${String(error)}`));
  return created;
};

// Every change to the open library comes through here: music added on this phone, edits, another device's changes. A
// change the server does not have yet only marks the copy read before as outdated: it can still be undone, and a song
// deleted from the phone for it could not be fetched again offline. Once the version moves, the phone follows.
onLibraryChanged((version) => {
  if (!token) return;
  outdated = true;
  if (version <= matchedVersion) return;
  keptLibraryLoaded(version).catch((error: unknown) => log(`[kept] could not follow library version ${version}: ${String(error)}`));
});

/**
 * A library was opened (or saved) at `version`: keeping reads it again and makes the phone match the kept list. A copy of a file
 * converted to the split format since it was fetched leaves first, so the loop fetches the new pieces like any kept song
 * (on Wi-Fi; until then the song streams); one of a file only moved stays (`keptLayout`). Checked at every load, it
 * holds whoever converted the file and however the app was stopped in between. Failed downloads no kept item holds any
 * more are dropped from the engine too.
 */
export const keptLibraryLoaded = async (version = matchedVersion): Promise<void> => {
  matchedVersion = Math.max(matchedVersion, version);
  outdated = true;
  const created = await ready();
  await libraryUpToDate();
  const converted = await staleCopies();
  if (converted.length) {
    log(`[kept] ${converted.length} kept file(s) converted to the split format since they were fetched, fetched again: ${converted.join(", ")}`);
    await nativeRemove(converted);
    native = await nativeGetState();
  }
  await created.reconcile();
  const held = new Set(created.status().songs.map((song) => song.fileId));
  const stale = songItems().filter((item) => item.status === "failed" && !held.has(item.id)).map((item) => item.id);
  if (stale.length) await nativeRemove(stale);
  publish(created.status());
};

/** This phone converted files to the split format (PAR-FMT-01): their kept copies are checked at once. */
export const keptFilesConverted = async (fileIds: string[]): Promise<void> => {
  log(`[kept] ${fileIds.length} file(s) converted to the split format: ${fileIds.join(", ")}`);
  await keptLibraryLoaded();
};

export const keepItem = async (kind: KeptKind, id: string, choice: string | null) => publish(await (await beforeKeeping()).keep(kind, keptId(kind, id), choice));

export const unkeepItem = async (kind: KeptKind, id: string) => publish(await (await ready()).unkeep(kind, keptId(kind, id)));

/**
 * Settings › Manage offline content › Remove all (OFFL-MANAGE-01): every kept item the active profile sees is unkept, so
 * its songs leave the phone; other profiles' kept playlists stay.
 */
export const unkeepAll = async (): Promise<void> => {
  const created = await ready();
  const scope = activeViewingScope();
  for (const entry of created.status().entries) {
    if (entry.kind !== "playlist" || ownedByParrotScope(scope, entry.id)) publish(await created.unkeep(entry.kind, entry.id));
  }
};

/** One kept album, playlist or song with the songs it holds on the phone and the file kept for each. */
export type KeptItemSongs = { kind: KeptKind; id: string; songs: Array<{ trackId: string; fileId: string }> };

/**
 * Each kept item with its songs on the phone (OFFL-MANAGE-01), songs left out by hand excluded: the screen groups them
 * into artists › albums › songs and playlists › songs. A song two kept items share is listed under both.
 */
export const keptSongs = (): KeptItemSongs[] => {
  const fileOf = new Map(current.songs.map((song) => [song.trackId, song.fileId]));
  const scope = activeViewingScope();
  return kept.entries.flatMap((entry) =>
    entry.kind === "playlist" && !ownedByParrotScope(scope, entry.id)
      ? []
      : [
          {
            kind: entry.kind,
            id: entry.kind === "playlist" ? parrotUnscopedId(scope, entry.id) : entry.id,
            songs: library
              ? [...new Set(keptTrackIds(library, entry))].flatMap((trackId) => {
                  const fileId = fileOf.get(trackId);
                  return fileId ? [{ trackId, fileId }] : [];
                })
              : [],
          },
        ]
  );
};

/**
 * Manage offline content's bin on a song, an album, an artist or a playlist row (OFFL-MANAGE-01). A song's bin leaves
 * that song out of the library's kept albums and songs, or of one kept playlist; an album's, an artist's or a playlist's
 * bin also stops keeping the albums or the playlist outright, so songs that cannot play (never on the phone, so not
 * under the row) do not keep the item saved. A file another kept item still holds stays on the phone.
 */
export const removeKeptRow = async (row: OfflineManageRow) => {
  const trackIds = parrotOfflineTrackIds(row);
  const from = row.playlistId ? { playlist: keptId("playlist", row.playlistId) } : ("library" as const);
  const whole: Array<{ kind: "album" | "playlist"; id: string }> =
    row.kind === "playlist" || row.kind === "album"
      ? [{ kind: row.kind, id: keptId(row.kind, row.id) }]
      : row.kind === "artist"
        ? row.children.filter((child) => child.kind === "album").map((album) => ({ kind: "album" as const, id: album.id }))
        : [];
  log(`[kept] bin ${row.key}: ${trackIds.length} song(s), ${whole.length} whole item(s) from ${row.playlistId ? `playlist ${row.playlistId}` : "the library"}`);
  publish(await (await ready()).leaveOut(trackIds, from, whole));
};

/** The copies to ask about (PAR-OFFL-02); two or more is a real choice. */
export const keepChoices = async (kind: KeptKind, id: string): Promise<KeepCopyChoice[]> => (await beforeKeeping()).choices(kind, keptId(kind, id));

/** The complete kept file of a song, when it is kept here; null otherwise (or before keeping started). */
export const keptFileIdFor = (trackId: string): string | null => instance?.keptFileId(trackId) ?? null;

export const getKeptStatus = (): KeptStatus => current;

// An opted-in error report says songs were being kept on the phone (REL-LOG-06).
followReportJob(() => (current.downloading ? "download" : undefined));

export const subscribeKept = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Sign-out: the kept list and every kept song leave the phone. */
export const clearKeeping = async (): Promise<void> => {
  token = null;
  signOuts += 1;
  const created = await ready();
  await created.clear();
  library = null;
  outdated = false;
  matchedVersion = 0;
  publish(EMPTY_KEPT_STATUS);
};
