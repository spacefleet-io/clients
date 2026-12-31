import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, Download, FlaskConical, House, LibraryBig, ListMusic, Loader2, Play, Plus, Search, Settings, Shuffle, Trash2 } from "lucide-react";
import {
  DesktopAppTopNav,
  DesktopFeedbackDialog,
  DesktopTopNavLabel,
  DesktopTopNavMenu,
  DesktopTopNavMenuButton,
  type DesktopTopNavMenuEntry,
  desktopTopNavIconActionClassName,
  desktopTopNavItemClassName,
  NoticeBell,
} from "@space/desktop-shell/components";
import { createDesktopNoticeHistory } from "@space/desktop-shell/services/notifications";
import { createNotify } from "@space/desktop-shell/services/notify";
import type { JobOutcome, NoticeAction, NoticePart } from "@space/notify-core/kinds";
import { useAccountNews, useOnline } from "@space/desktop-shell/hooks";
import { useWindowFileDrop, WindowDropOverlay } from "@space/desktop-shell/window-drop";
import { DesktopTourHost, startDesktopTour } from "@space/desktop-shell/tour";
import tourDropVideo from "./assets/tour-drop.webm";
import { isParrotAudioFile } from "@space/parrot-ingest/audio-formats";
import {
  isParrotLyricsFileName,
  isSmartPlaylist,
  nextParrotSmartPlaylistSort,
  parrotSmartPlaylistName,
  parrotSmartPlaylistSortArrow,
  parrotSongActionList,
  parrotSongsQueryKey,
  sortParrotPageItems,
  sortParrotArtistSongs,
  sortParrotPageSongs,
  withParrotLikedPlaylist,
  type ParrotSmartPlaylistSort,
  type ParrotSongsQuery,
  type ParrotSongMenuContext,
} from "@space/parrot-core";
import { useOwnLyrics } from "./ownLyrics";
import { RenderBoundary } from "@space/ui/render-boundary";
import { Button, cn, Notifications, toast } from "@space/ui";
import { BadgerIconButton, badgerTopBarIcons } from "@space/ui/badger";
import { LibraryLoading } from "./LoadingMascot";
import { parrotSongsView } from "./songsView";
import { useParrotSongsQueries } from "@space/ui/parrot/songs-view";
import { usePlayerClockStore, withPlayerClock } from "./playerClock";
import { libraryContent } from "@space/shared/libraryContent";
import { importErrorPart, useImportJobs } from "@space/desktop-shell/import-jobs-list";
import { ImportJobs, ParrotImportJobList } from "./ImportJobs";
import { useExportNotifications, type ExportNotify } from "./ExportJobs";
import { MediaDetailTabs } from "@space/ui/badger/media-detail";
import { noticeTranslator } from "./noticeText";
import { WindowedTileGrid } from "@space/ui/windowed-tile-grid";
import {
  PARROT_TILE_REM,
  ParrotAlbumPageCover,
  ParrotAlbumTile,
  ParrotArtistPageCover,
  ParrotArtistTile,
  ParrotAlsoBy,
  ParrotBackButton,
  ParrotPageHeader,
  ParrotPageTabs,
  ParrotSongList,
  ParrotTileGrid,
  type ParrotNameLinks,
} from "@space/ui/parrot/library";
import { ParrotNameLink } from "@space/ui/parrot";
import { ParrotGenreGallery, ParrotGenrePageView, type ParrotGenreLabels } from "@space/ui/parrot/genres";
import { ApiError, type MusicGenres } from "@space/shared/api";
import { ParrotAlbumMenu, parrotCardControls, parrotSongMenuItems, type ParrotCardPlayer } from "@space/ui/parrot/card-actions";
import { ParrotConfirmDialog, ParrotPlaylistArt, ParrotPlaylistTile, ParrotSmartPlaylistBadge, useParrotPlaylistEditor } from "@space/ui/parrot/playlists";
import { ParrotMenu, type ParrotMenuItem } from "@space/ui/parrot/menu";
import {
  parrotLibraryToolbarLabels,
  parrotSongColumnsControl,
  ParrotLibraryToolbar,
  ParrotSmartPlaylistControls,
  useParrotLibraryPrefs,
  useParrotLibraryShown,
  useParrotSongFilterOptions,
} from "@space/ui/parrot/library-toolbar";
import { useParrotPageSongLists } from "@space/ui/parrot/page-song-columns";
import { KeepButton, type KeepState, KeptLine } from "@space/ui/keep-offline";
import { ParrotKeepChoiceDialog, ParrotKeptMark } from "@space/ui/parrot/offline";
import {
  ParrotEditArtistDialog,
  ParrotEditMetadataDialog,
  type ParrotArtistPictureChoice,
  type ParrotCoverInput,
  type ParrotEditFields,
} from "@space/ui/parrot/manage";
import { ParrotNowPlaying, type ParrotLyricsFetchControl, type ParrotNowPlayingTab } from "@space/ui/parrot/screens";
import { showScreenNotice, useLeaveGoneScreen, useScreenFallback, type ScreenNoticeKey } from "@space/ui/screen-watchdog";
import {
  PARROT_HOME_SCREEN,
  parrotParentScreen,
  parrotScreenOfPath,
  parrotScreenPath,
  parrotScreenShape,
  type ParrotLibraryList,
  type ParrotScreen,
} from "@space/ui/parrot/screen-routes";
import { ParrotCentralSearchPalette } from "@space/ui/parrot/central-search";
import { useParrotPlaylistTags } from "@space/ui/parrot/playlist-tags";
import { UnpaidAccessSign } from "./UnpaidAccessSign";
import { useSearchPaletteShortcut } from "@space/ui";
import { searchPaletteStrings } from "@space/shared/searchPaletteStrings";
import {
  addToQueue,
  applyPlaylistEditsLocally,
  offlineReach,
  currentEntry,
  emptyQueue,
  formatDuration,
  historyStorageKey,
  notificationsStorageKey,
  isLikedPlaylist,
  jumpTo,
  homeAlbumStart,
  parrotEditFields,
  parrotEditTarget,
  parseHistory,
  createHomePublisher,
  mergeHistories,
  newerSavedQueue,
  parseSavedQueue,
  profileHomeKeys,
  queueStorageKey,
  readProfileItem,
  type ProfileHomeKeys,
  rememberPosition,
  rememberQueue,
  restoreQueue,
  playlistEntries,
  newToUpNext,
  playNext,
  recordPlay,
  recordPosition,
  shuffleQueue,
  startQueue,
  type HistoryAlbum,
  type ListeningHistory,
  type RestoredQueue,
  type SavedQueue,
  type ParrotManageTarget,
  type ParrotLyrics,
  albumPageRows,
  copyFormatName,
  type ParrotPlaylist,
  type ParrotPlaylistEdit,
  type PlayQueue,
  type KeepCopyChoice,
  type KeptKind,
  type KeptStatus,
  type ParrotSongMoreEdit,
  parrotSongFieldValueCounts,
  parrotSongMoreLabels,
  buildParrotGenreIndex,
  buildParrotGenreLibrary,
  parrotCentralSearchFilters,
  type ParrotCentralSearchFilter,
  type ParrotCentralSearchGroupKind,
  type ParrotCentralSearchSource,
} from "@space/parrot-core";
import { COVER_MAX_BYTES } from "@space/shared/coverPicture";
import type { ParrotLibraryTrack } from "@space/parrot-ingest";
import type { ParrotImportScan, ParrotImportStatus, ParrotLibrary, ParrotState } from "../../shared/ipc";
import { applyParrotLibraryPatch } from "../../shared/libraryPatch";
import { SettingsPage, type ParrotSettingsSection } from "./AccountSettings";
import { ProfileSetupOverlays, useDesktopProfileStore } from "@space/desktop-shell/start";
import { parrotProfilesLog, parrotStartApp } from "./startApp";
import { ParrotProfileMenu, parrotProfilesT, useParrotCurrentProfile } from "@space/ui/profiles";
import { FounderBanner } from "@space/ui/founder";
import { useParrotFounderStatus } from "./founder";
import AddMusic from "./AddMusic";
import Home, { EmptyMusicLibrary } from "./Home";
import { countText, type Translate } from "./i18n";
import { editLyricsLabels, useEditLyrics } from "./editLookups";
import { editSuggestLabels, useEditSuggest } from "./editSuggest";
import AutoPlanOffer from "./AutoPlanOffer";
import ImportQuotaCheck from "./ImportQuotaCheck";
import ImportReview, { coverFrameLabels } from "./ImportReview";
import Plans from "./Plans";
import Player from "./Player";
import { DesktopStreamSlotPrompt } from "@space/ui/desktop-stream-slot-prompt";
import { useSignOutWithKeyCheck } from "./SignOutKeyCheck";
import PairDevice from "./PairDevice";
import { startLoudnessPass } from "./loudness";
import { useNoteScreen } from "@space/desktop-shell/hooks";
import { useReportScreen } from "@space/error-report/react";
import { libraryScreenShape } from "./reportScreen";
import { formatLocalizedStorage } from "@space/shared/format";
import { useAppPlaybackMark } from "@space/ui/app-playback-mark";
import { usePlaybackUploadsLease } from "./playbackUploads";

export { waveBarsFor } from "@space/ui/parrot/screens";

type Props = { t: Translate; state: ParrotState; onState: (state: ParrotState) => void };

/** The album and artist grids: a row of square covers with their two lines is about 240 px at 1440 px. */
const TILE_GRID = { tag: "parrot-tile-grid", guessedRowPx: 240, guardClassName: "aspect-square" } as const;
/** Where a failed job's notice leads: the Jobs panel (UX-NOTICE-10). */
const JOBS_TARGET = "jobs";
const OPEN_JOBS: NoticeAction = { label: { key: "notify.job.openJobs" }, target: JOBS_TARGET };
/**
 * The account news' neutral targets (UX-NOTICE-05). Parrot keeps a new device, the plan and the storage under
 * Settings ▸ Account: pairing another device, the plan panel and its storage.
 */
const ACCOUNT_NEWS_TARGETS = new Set(["devices", "billing", "storage"]);
/**
 * The account's news through main, which holds the session; a refused read throws its code for the log, a read that
 * never reached the server throws the SDK's own `no_response`, so the poll logs it at info (REL-LOG-06).
 */
const fetchAccountNews = async () => {
  const result = await window.parrot.listAccountNotices();
  if (!result.ok) throw result.unreachable ? new ApiError(0, { error: "no_response" }) : new Error(result.code);
  return result.value;
};
const onAccountNewsError = (message: string, error: unknown, level: "info" | "warn") =>
  console[level](`[parrot:account-news] ${message}`, error instanceof Error ? error.message : String(error));

/** A queued song is the same song as another when the ids match: the library hands out fresh rows (PAR-CARD-02). */
const songId = (track: ParrotLibraryTrack) => track.id;

/** The library's lists (the chips). Playlists have their own top-bar tab (PAR-NAV-02). */
type View = "albums" | "artists" | "songs";
/** The pages of the signed-in app: the top-bar tabs and icons, and the pages opened from them. */
type Route =
  | { kind: "home" }
  | { kind: "library" }
  | { kind: "playlists" }
  | { kind: "album"; id: string }
  | { kind: "artist"; id: string }
  | { kind: "playlist"; id: string }
  /** A genre's page (PAR-LIB-07): its path from a family tile down, through the chips. */
  | { kind: "genre"; path: string[] }
  | { kind: "nowPlaying"; tab: ParrotNowPlayingTab }
  /**
   * Settings: the gear opens it on General; the avatar menu opens it on Account, on the profiles (UX-TOP-02), with
   * `addProfile` straight on a new one. `visit` makes each menu pick open the page afresh.
   */
  | { kind: "settings"; section?: ParrotSettingsSection; addProfile?: boolean; visit?: number };

/** The route as the screen watchdog's path (UX-CRASH-03): the library's open list is state beside the route. */
const parrotScreenOf = (route: Route, list: ParrotLibraryList): ParrotScreen => {
  switch (route.kind) {
    case "library":
      return { kind: "library", list };
    case "settings":
      return { kind: "settings", section: route.section, addProfile: route.addProfile };
    default:
      return route;
  }
};

/** The pages an empty library cannot show (UX-LIBTAB-01): the library, its playlists, and what opens from them. */
const isLibraryRoute = (route: Route): boolean =>
  route.kind === "library" || route.kind === "album" || route.kind === "artist" || route.kind === "playlists" || route.kind === "playlist" || route.kind === "genre";

// #3350 C4: the two pages that show the playing position read it from the clock themselves.
const ClockedHome = withPlayerClock(Home);
const ClockedNowPlaying = withPlayerClock(ParrotNowPlaying);

/** The edit dialog's fields from a song's or an album's details (the album artist goes in the artist field). */
/**
 * The signed-in app in the approved design (PAR-LOOK-01, PAR-NAV-01): the top bar with the Home, Library and
 * Playlists tabs, the "+" that adds music (UX-ADD-01), the notifications and settings icons and the current profile's
 * avatar menu with Sign out (UX-TOP-02);
 * Settings holds the account (UX-SET-01); Home (PAR-HOME-01); the library with its
 * album, artist and playlist pages (PAR-PL-02); the heart on songs (PAR-PL-04); the now-playing page; and the player
 * bar at the bottom (PAR-PLAY-01).
 */
export default function Library({ t, state, onState }: Props) {
  const language = state.setup.language;
  const userId = state.user?.id ?? "anonymous";
  // WAIT-FOUND-04: the one-time founder banner above the page, read at start, after a sign-in and on coming back.
  const founder = useParrotFounderStatus(window.parrot, state.user?.id ?? null);
  // ACCT-PROF-05, UX-TOP-02: one profile store for the avatar menu and Settings ▸ Account ▸ Profiles.
  const profileStore = useDesktopProfileStore("parrot", userId, typeof window.parrot?.listProfiles === "function" ? window.parrot : null);
  const settingsVisits = useRef(0);
  const openProfiles = (addProfile: boolean) => {
    settingsVisits.current += 1;
    go({ kind: "settings", section: "account", addProfile, visit: settingsVisits.current });
  };
  const [library, setLibrary] = useState<ParrotLibrary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>("albums");
  // PAR-LIB-07: the library's fourth tab, Genres, is open instead of Albums, Artists or Songs.
  const [genresTab, setGenresTab] = useState(false);
  const [route, setRoute] = useState<Route>({ kind: "home" });
  // OPS-BIZ-20: each page the library opens (home, an album, an artist, settings…) counts as one opened screen.
  useNoteScreen(window.parrot, JSON.stringify(route));
  // REL-LOG-06: an error report's screen, the page's shape only (no album, artist, playlist or genre).
  useReportScreen(libraryScreenShape(route, genresTab ? "genres" : view));
  const [previous, setPrevious] = useState<Route[]>([]);
  const [playing, setPlaying] = useState(false);
  // #3350 C4: the position lives outside this component's state, so a tick redraws only Home or Now playing.
  const clock = usePlayerClockStore();
  const seekRef = useRef<((ms: number) => void) | null>(null);
  const toggleRef = useRef<(() => void) | null>(null);
  const [lyrics, setLyrics] = useState<{ trackId: string; lyrics: ParrotLyrics | null } | null>(null);
  /** The "Fetch lyrics" button's state for one song (PAR-LYR-05); another song starts idle. */
  const [lyricsFetch, setLyricsFetch] = useState<{ trackId: string; state: ParrotLyricsFetchControl["state"] } | null>(null);
  const [importStatus, setImportStatus] = useState<ParrotImportStatus | null>(null);
  // PAR-UP-05: the scan waiting for the user's answer in the confirm dialog.
  const [importScan, setImportScan] = useState<ParrotImportScan | null>(null);
  /** ACCT-SCALE-02: an import has just started, the moment the automatic plan is suggested. */
  const [importStarted, setImportStarted] = useState<{ name: string | null } | null>(null);
  // UX-JOBS-02: this account's imports, for an album's Jobs tab; the album whose Jobs tab is open, if any.
  const importJobs = useImportJobs(window.parrot);
  const [albumJobsOpen, setAlbumJobsOpen] = useState<string | null>(null);
  // PAR-LIB-11: the artist whose Songs tab is open, if any; any other artist's page opens on its Albums tab.
  const [artistSongsOpen, setArtistSongsOpen] = useState<string | null>(null);
  const reviewImport = useCallback(() => void window.parrot.getImportScan().then(setImportScan), []);
  const [queue, setQueue] = useState<PlayQueue<ParrotLibraryTrack>>(emptyQueue);
  // The shooting stars behind every page (Home included: it renders inside this component) pause while music plays.
  useAppPlaybackMark(playing);
  // PAR-UP-15: imports slow down or pause while a song plays, as this computer's setting says.
  usePlaybackUploadsLease(playing);
  const [startAt, setStartAt] = useState<{ key: number; ms: number } | null>(null);
  // ACCT-SQUAD-02: each profile has its own history and last queue (PAR-HOME-02) on this computer. Nothing is read or
  // written until the profile is known, so one profile's Home never shows or takes the other's.
  const { ready: profileReady, profile: currentProfile } = useParrotCurrentProfile(profileStore);
  const homeProfileId = currentProfile?.id ?? null;
  const homeProfileIsMain = currentProfile?.isMain ?? false;
  const homeKeys = useMemo(
    () => (profileReady ? profileHomeKeys(userId, homeProfileId === null ? null : { id: homeProfileId, isMain: homeProfileIsMain }) : null),
    [profileReady, userId, homeProfileId, homeProfileIsMain]
  );
  const homeKeysRef = useRef<ProfileHomeKeys | null>(null);
  const [history, setHistory] = useState<ListeningHistory>(() => parseHistory(null));
  // PAR-HOME-02: the last queue played on this computer, next to the history: Home's "Jump back in" puts it back.
  const [savedQueue, setSavedQueue] = useState<SavedQueue | null>(null);
  useEffect(() => {
    const previous = homeKeysRef.current;
    homeKeysRef.current = homeKeys;
    if (!homeKeys) return;
    const loadedHistory = parseHistory(readProfileItem(localStorage, homeKeys.history, historyStorageKey(userId), homeKeys.isMain));
    const saved = parseSavedQueue(readProfileItem(localStorage, homeKeys.queue, queueStorageKey(userId), homeKeys.isMain));
    // Another profile chosen in this window: the song playing and the queue are the previous profile's, so they stop.
    const switched = previous !== null && previous.queue !== homeKeys.queue && previous.queue !== queueStorageKey(userId);
    console.info("[parrot-last-queue] loaded", { key: homeKeys.queue, switched, albums: loadedHistory.albums.length, songs: saved?.songs.length ?? 0, position: saved?.position ?? null, positionMs: saved?.positionMs ?? null });
    setHistory(loadedHistory);
    setSavedQueue(saved);
    // Keys keep counting, so the next song the player sees is a new one even if it is the same song.
    if (switched) setQueue((current) => ({ ...emptyQueue<ParrotLibraryTrack>(), nextKey: current.nextKey }));
  }, [homeKeys, userId]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false);
  // UX-NOTICE-06: a click on the system notification of a job that ended while the window was hidden opens Jobs.
  useEffect(() => window.parrot.hiddenJobNotices?.onOpenJobs(() => setJobsOpen(true)), []);
  const [searchOpen, setSearchOpen] = useState(false);
  // UX-TOP-04: the burger's sheet, and the bell's tray it can open too, once only the burger fits the bar.
  const [menuOpen, setMenuOpen] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  // UX-SEARCH-03: Ctrl/Cmd+F opens the one search too, as Ctrl/Cmd+K does.
  useSearchPaletteShortcut(() => setSearchOpen(true), true, { find: true });
  // UX-NOTICE-04: the history behind the bell, one per user (the key an older version saved it under).
  const noticeHistory = useMemo(() => createDesktopNoticeHistory(notificationsStorageKey(userId)), [userId]);
  // UX-NOTICE-13: entries keep their text keys, so the tray and the toasts follow a language change.
  const noticeT = useMemo(() => noticeTranslator(language, t), [language, t]);
  /**
   * A notice's button or history entry leads here: "jobs" opens the Jobs panel (UX-NOTICE-10), the account's news
   * opens Settings ▸ Account (UX-NOTICE-05).
   */
  const openNoticeTarget = useCallback((target: string) => {
    if (target === JOBS_TARGET) setJobsOpen(true);
    if (!ACCOUNT_NEWS_TARGETS.has(target)) return;
    settingsVisits.current += 1;
    setPrevious([]);
    setRoute({ kind: "settings", section: "account", visit: settingsVisits.current });
  }, []);
  // UX-NOTICE-05: the account's news joins the history now, every minute and when the window comes back.
  useAccountNews({ history: noticeHistory, fetchNews: fetchAccountNews, onError: onAccountNewsError });
  const notices = useMemo(() => createNotify({ history: noticeHistory, t: noticeT, openTarget: openNoticeTarget }), [noticeHistory, noticeT, openNoticeTarget]);
  // The import and export listeners are set up once; they reach the notices of the moment through this.
  const noticesRef = useRef(notices);
  noticesRef.current = notices;
  /** A job's end: a toast either way; a failure also goes in the history with "Open Jobs" (UX-NOTICE-10). */
  const notifyJob = (key: string, outcome: JobOutcome, title: NoticePart, message: NoticePart) =>
    noticesRef.current.notify({ key, outcome, level: outcome === "done" ? "success" : "error", title, message, ...(outcome === "failed" ? { action: OPEN_JOBS } : {}) });
  const { requestSignOut, dialog: signOutKeyCheckDialog } = useSignOutWithKeyCheck({ t, state, onSignedOut: onState });
  /** The song, album or artist waiting in the delete confirm, with what the delete would remove (PAR-LIB-03). */
  const [removing, setRemoving] = useState<{ target: ParrotManageTarget; title: string; trackCount: number } | null>(null);
  // PAR-OFFL-01/03: what is kept on this computer, and the copy question when there is one.
  const [kept, setKept] = useState<KeptStatus | null>(null);
  const [libraryPrefs, setLibraryPrefs] = useParrotLibraryPrefs();
  const [choosing, setChoosing] = useState<{ kind: KeptKind; id: string; choices: KeepCopyChoice[] } | null>(null);
  /**
   * The edit dialog (PAR-META-16). `fields` opens the form; `current` is the library's values, so what the user or a
   * picked suggestion (PAR-META-18) changed is marked as changed.
   */
  const [editing, setEditing] = useState<{
    target: ParrotManageTarget & { kind: "track" | "album" };
    fields: ParrotEditFields;
    current: ParrotEditFields;
    coverUrl: string | null;
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  /** The artist edit dialog (PAR-META-31): the artist's current name and photo. */
  const [editingArtist, setEditingArtist] = useState<{ id: string; name: string; pictureUrl: string | null } | null>(null);

  // PAR-UP-07: artists whose photo the import stopped fetching keep their loading picture until a library read started
  // after that (by load number) is in, so a found photo replaces the shimmer without a drawn picture in between.
  const loadsStarted = useRef(0);
  const [settlingArtists, setSettlingArtists] = useState<ReadonlyMap<string, number>>(new Map());
  const load = async (refresh: boolean) => {
    setLoadError(null);
    loadsStarted.current += 1;
    const started = loadsStarted.current;
    // A read that fails after a later read or patch already updated the window is stale: its error would sit over the
    // library shown (seen at start-up after an update, the first read failing before the network was up).
    const failed = (error: string) => {
      if (loadsStarted.current !== started) {
        console.info("[parrot:library] older read failed, a newer one is shown", JSON.stringify({ started, latest: loadsStarted.current, error }));
        return;
      }
      setLoadError(error);
    };
    try {
      const result = await window.parrot.getLibrary(refresh);
      if (result.ok) {
        setLibrary(result.library);
        setLoadError(null);
        setSettlingArtists((settling) => (settling.size ? new Map([...settling].filter(([, from]) => from > started)) : settling));
      } else failed(result.error);
    } catch (error) {
      // A read that fails in main (it answered "database is not open" mid-import) shows here, not as an uncaught promise.
      console.error("[parrot:library] load failed", error);
      failed(error instanceof Error ? error.message : String(error));
    }
  };

  // UX-ADD-01: what the "+", the empty library or a drop asked to scan. Asked while an import runs or waits in its
  // review, main keeps the sources and scans them once it is over: the window says so and keeps the status it shows.
  const scanned = (status: ParrotImportStatus) => {
    if (status.queuedSources === undefined) {
      setImportStatus(status);
      return;
    }
    console.info(`[parrot:import] ${status.queuedSources} source(s) wait behind the import`);
    toast.info(t("addMusic.dropQueued"));
  };

  // UX-ADD-01: song files or folders dropped anywhere on the window are scanned like the "+" picks them, so the same
  // confirm dialog (PAR-UP-05) shows what was found; audio files are read as songs and .lrc/.txt files as lyrics
  // (PAR-UP-01, PAR-LYR-09), which the same review places on songs. UX-ADD-02: images are left out silently, any other
  // file gets a short toast. A drop during an import waits behind it (above). A drop the desktop loses on its way to the
  // window (KWin on Wayland, KDE bug 484018) never arrives: the window says so and offers the "+" dialog instead.
  const drop = useWindowFileDrop({
    getPathForFile: window.parrot.getPathForFile,
    isImportableFile: (path) => isParrotAudioFile(path) || isParrotLyricsFileName(path),
    onRefused: (names) => {
      console.info(`[parrot:window-drop] refused ${names.length} file(s)`);
      toast.info(t("addMusic.dropOnlySongs"));
    },
    onDropLost: () => {
      toast.warning(t("addMusic.dropLost"), { id: "parrot-drop-lost", action: { label: t("addMusic.label"), onClick: () => setAddOpen(true) } });
    },
    onDrop: (paths) => {
      console.info(`[parrot:window-drop] dropped ${paths.length} path(s)`);
      void window.parrot.scanImport(paths).then(
        (status) => {
          scanned(status);
          if (status.phase !== "scanning" || status.queuedSources !== undefined) drop.stopProcessing();
        },
        (error: unknown) => {
          console.error("[parrot:window-drop] scan failed", error);
          drop.stopProcessing();
        }
      );
    },
  });

  // PAR-EMPTY-01: the empty library's "Add a folder" opens the system folder picker, then the same scan as the "+"; the
  // tour's "or pick files" (PAR-TOUR-01) does the same with songs. Resolves whether anything was picked.
  const pickAndScan = async (kind: "files" | "folders"): Promise<boolean> => {
    const paths = kind === "files" ? await window.parrot.pickFiles() : await window.parrot.pickFolders();
    console.info(`[parrot:empty-library] picked ${kind}`, paths.length);
    if (paths.length === 0) return false;
    try {
      scanned(await window.parrot.scanImport(paths));
    } catch (error) {
      console.error("[parrot:empty-library] scan failed", error);
      toast.error(t("addMusic.scanFailed"));
    }
    return true;
  };

  useEffect(() => {
    void load(false);
    void window.parrot.getImportStatus().then(setImportStatus);
    void window.parrot.getImportScan().then(setImportScan);
    let fetching: string[] = [];
    let phase = "";
    return window.parrot.onImportStatus((status) => {
      const phaseChanged = status.phase !== phase;
      phase = status.phase;
      setImportStatus(status);
      const nowFetching = status.fetchingArtists ?? [];
      const settled = fetching.filter((id) => !nowFetching.includes(id));
      fetching = nowFetching;
      // Cleared by the first load that starts from now on.
      if (settled.length) setSettlingArtists((settling) => new Map([...settling, ...settled.map((id) => [id, loadsStarted.current + 1] as const)]));
      // A dropped folder's overlay stays until its scan is read; the confirm dialog takes over from there.
      if (status.phase !== "scanning") drop.stopProcessing();
      // PAR-UP-05: a finished scan opens the confirm dialog; nothing uploads until the user confirms.
      if (status.phase === "review") void window.parrot.getImportScan().then(setImportScan);
      // PAR-UP-03: each song the import stores is published at once and comes as a patch (below, #2509); the import's
      // end shows the library main holds, read back from the server no more. A stopped import (UX-JOBS-02) keeps
      // what it already published, so its end shows the library too.
      if (status.phase === "done" || status.phase === "cancelled") void load(false);
      // A finished import says so once (UX-JOBS-01); a failed one stays in the history (UX-NOTICE-10).
      if (!phaseChanged) return;
      if (status.phase === "done") {
        const counts = { imported: status.imported, skipped: status.skipped, failed: status.failed };
        notifyJob("import", "done", { key: "notify.job.importDone" }, { key: "import.done", vars: counts });
      }
      if (status.phase === "failed") notifyJob("import", "failed", { key: "notify.job.importFailed" }, importErrorPart(status.error ?? ""));
    });
  }, []);
  // UX-ADD-01: a review with no confirm dialog on screen (its dialog closed while main kept the review, or its scan
  // never came) blocks nothing: the scan is read again and the dialog reopens, or main has none and the review ends.
  const orphanReview = importStatus?.phase === "review" && !importScan;
  useEffect(() => {
    if (!orphanReview) return;
    let current = true;
    void (async () => {
      const scan = await window.parrot.getImportScan();
      if (!current) return;
      if (scan) {
        setImportScan(scan);
        return;
      }
      const now = await window.parrot.getImportStatus();
      if (!current) return;
      if (now.phase !== "review" || now.running) {
        setImportStatus(now);
        return;
      }
      console.warn("[parrot:import] review without a scan cleared");
      setImportStatus(await window.parrot.cancelImport());
    })();
    return () => {
      current = false;
    };
  }, [orphanReview]);
  useEffect(() => {
    void window.parrot.getKept().then(setKept);
    return window.parrot.onKept(setKept);
  }, []);

  const saveHistory = useCallback(
    (change: (history: ListeningHistory) => ListeningHistory) =>
      setHistory((current) => {
        const next = change(current);
        const key = homeKeysRef.current?.history;
        if (next !== current && key) localStorage.setItem(key, JSON.stringify(next));
        return next;
      }),
    []
  );
  const saveQueue = useCallback(
    (change: (saved: SavedQueue | null) => SavedQueue | null) =>
      setSavedQueue((current) => {
        const next = change(current);
        const key = homeKeysRef.current?.queue;
        if (next !== current && next && key) {
          localStorage.setItem(key, JSON.stringify(next));
          console.info("[parrot-last-queue] saved", { key, songs: next.songs.length, position: next.position, positionMs: next.positionMs, shuffle: next.shuffle, repeat: next.repeat });
        }
        return next;
      }),
    []
  );
  // Every change of the queue (a song starts, Add to queue, shuffle, repeat, a jump) is saved as it stands; a stopped,
  // empty queue keeps the session saved before, so Home still offers it.
  useEffect(() => {
    saveQueue((current) => rememberQueue(current, queue, songId, Date.now()));
  }, [queue, saveQueue]);
  // PAR-HOME-02: the session is the account's, not this computer's. The library carries the last one any device saved;
  // when it was saved after this window's own, "Jump back in" resumes it (latest save wins).
  const syncedSession = library?.lastSession ?? null;
  const syncedRef = useRef(syncedSession);
  syncedRef.current = syncedSession;
  // PAR-HOME-02: so is the history. Home and the Recently played sort show this computer's plays merged with every other
  // device's, as the library carries them.
  const syncedHistory = library?.listeningHistory ?? null;
  const syncedHistoryRef = useRef(syncedHistory);
  syncedHistoryRef.current = syncedHistory;
  const accountHistory = useMemo(() => mergeHistories(history, syncedHistory), [history, syncedHistory]);
  useEffect(() => {
    console.info("[parrot-home-sync] history shown", { local: history.albums.length, synced: syncedHistory?.albums.length ?? 0, shown: accountHistory.albums.length, newest: accountHistory.albums[0]?.albumId ?? null });
  }, [accountHistory]);
  useEffect(() => {
    if (!homeKeys || !syncedSession) return;
    saveQueue((current) => {
      const next = newerSavedQueue(current, syncedSession);
      if (next !== current) console.info("[parrot-last-queue] another device's session is newer", { songs: next?.songs.length ?? 0, position: next?.position ?? null, positionMs: next?.positionMs ?? null, savedAt: next?.savedAt ?? null, localSavedAt: current?.savedAt ?? null });
      return next;
    });
  }, [homeKeys, syncedSession, saveQueue]);
  // The window's session and history go to the library when the music pauses (after 3 s still paused), the window is
  // hidden or closes: not at every song, since each save publishes the whole library. A session no newer than the
  // synced one stays; the history goes when it adds plays the library lacks.
  const savedQueueRef = useRef(savedQueue);
  savedQueueRef.current = savedQueue;
  const historyRef = useRef(history);
  historyRef.current = history;
  const [publisher] = useState(() =>
    createHomePublisher({
      current: () => savedQueueRef.current,
      synced: () => syncedRef.current,
      history: () => historyRef.current,
      syncedHistory: () => syncedHistoryRef.current,
      publish: async (home, why) => {
        const result = await window.parrot.saveHome(home);
        if (!result.ok) throw new Error(`${why}: ${result.error}`);
        setLibrary(result.library);
      },
      log: (message, details) => console.info(`[parrot-home-publish] ${message}`, details ?? {}),
    })
  );
  useEffect(() => publisher.playing(playing), [playing, publisher]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") publisher.flush("hidden");
    };
    const closing = () => publisher.flush("closing");
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", closing);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", closing);
      publisher.stop();
    };
  }, [publisher]);

  const keptSongs = useMemo(() => new Map((kept?.songs ?? []).map((song) => [song.trackId, song.onDevice])), [kept]);
  const keptEntries = useMemo(() => new Map((kept?.entries ?? []).map((entry) => [`${entry.kind}:${entry.id}`, entry])), [kept]);
  const keptEntry = (kind: KeptKind, id: string) => keptEntries.get(`${kind}:${id}`);
  const keepState = (kind: KeptKind, id: string): KeepState => {
    const entry = keptEntry(kind, id);
    if (entry) return entry.done < entry.total ? "downloading" : "kept";
    // A song a kept album or playlist holds shows where it is (PAR-OFFL-01).
    if (kind === "song" && keptSongs.has(id)) return keptSongs.get(id) ? "kept" : "downloading";
    return "off";
  };
  /** Keeps (asking which copy only when there is a real choice, PAR-OFFL-02) or removes from this computer. */
  const toggleKeep = async (kind: KeptKind, id: string) => {
    if (keptEntry(kind, id)) {
      setKept(await window.parrot.unkeep(kind, id));
      return;
    }
    const choices = await window.parrot.keepChoices(kind, id);
    if (choices.length >= 2) setChoosing({ kind, id, choices });
    else setKept(await window.parrot.keep(kind, id, null));
  };
  const keepButton = (kind: KeptKind, id: string, size: "sm" | "md" = "md", testId?: string) => (
    <KeepButton
      state={keepState(kind, id)}
      held={kind === "song" && !keptEntry(kind, id) && keptSongs.has(id)}
      labels={{ keep: t("kept.keep"), remove: t("kept.remove"), held: t("kept.held") }}
      onToggle={() => void toggleKeep(kind, id)}
      size={size}
      testId={testId}
    />
  );
  const keptLine = (kind: KeptKind, id: string) => {
    const entry = keptEntry(kind, id);
    if (!entry) return null;
    return <KeptLine text={entry.done < entry.total ? t("kept.downloading", { done: entry.done, total: entry.total }) : t("kept.line", { size: formatLocalizedStorage(entry.bytes, language) })} />;
  };

  const albums = library?.albums ?? [];
  const artists = library?.artists ?? [];
  const tracks = useMemo(() => (library?.tracks ?? []).filter((track) => track.fileId), [library]);
  // PAR-PLAY-03 item 2: songs imported without a ReplayGain tag are measured in the background, once. PAR-FIELD-02: so
  // is their tempo, and again when the library's tempos come from an older detector; nothing runs before it loaded.
  const bpmDetector = library ? library.bpmDetector : null;
  useEffect(() => (bpmDetector === null ? undefined : startLoudnessPass(tracks, bpmDetector, setLibrary)), [tracks, bpmDetector]);
  // UX-WAIT-04: the empty library is a verdict, never a default. Until the first load answers (`library` still null),
  // Home and the library page show the loading screen; only an opened library with no song is empty.
  const content = libraryContent({ itemCount: tracks.length, settled: library !== null });
  // UX-LIBTAB-01: an empty library cannot be opened, nor its playlists. The Library and Playlists tabs are greyed out
  // once the opened library holds no song, and open again as soon as the first song lands (the library reloads on every
  // change); a window left on either (its last song deleted) goes back to Home. The route is read when the update runs,
  // not from this render: a page opened in between (Settings clicked in the frame the library emptied, release smoke of
  // parrot-desktop-v0.1.44) stays open instead of being sent Home.
  const libraryClosed = content === "empty";
  const onLibraryRoute = isLibraryRoute(route);
  useEffect(() => {
    if (!libraryClosed || !onLibraryRoute) return;
    console.info("[parrot-nav] library empty: back to home", JSON.stringify({ from: route.kind }));
    setPrevious([]);
    setRoute((current) => (isLibraryRoute(current) ? { kind: "home" } : current));
  }, [libraryClosed, onLibraryRoute, route.kind]);
  // PAR-LIB-06: the open tab's list as its sort and filters leave them.
  const likedSongIds = useMemo(() => new Set((library?.playlists ?? []).find((playlist) => isLikedPlaylist(playlist.id))?.trackIds ?? []), [library]);
  // PAR-GENRE-01: the catalog's genre list (kept on this computer, asked again weekly) tidies the shown genres and
  // builds the Genres tab's tree; without it the genres split on ";" only and every one sits under Other.
  const [genreCatalog, setGenreCatalog] = useState<MusicGenres | null>(null);
  useEffect(() => {
    void window.parrot.getGenreCatalog?.().then(
      (catalog) => setGenreCatalog(catalog),
      (error: unknown) => console.warn(`[parrot:genres] genre list unavailable: ${String(error)}`)
    );
  }, []);
  const genreIndex = useMemo(() => (genreCatalog ? buildParrotGenreIndex(genreCatalog) : null), [genreCatalog]);
  const genreLibrary = useMemo(() => buildParrotGenreLibrary(albums, tracks, genreIndex), [albums, tracks, genreIndex]);
  // PAR-FIELD-01: the user's own song fields, as columns, sort lines and ranges beside the built-in ones.
  const songFields = useMemo(() => library?.songFields ?? [], [library]);
  // PAR-LIB-06: the fields are the library's once it holds songs; a remembered pick on a deleted field then goes.
  const shown = useParrotLibraryShown({
    tab: view,
    albums,
    artists,
    songs: tracks,
    history: accountHistory,
    likedSongIds,
    genreIndex,
    songFields,
    songFieldsKnown: tracks.length > 0,
    songsView: parrotSongsView(),
  });
  // PAR-OFFL-04: offline, what is not kept on this computer is greyed out and does not play. Null while online.
  const online = useOnline();
  const reach = useMemo(
    () => (online ? null : offlineReach(new Set([...keptSongs].filter(([, onDevice]) => onDevice).map(([id]) => id)), tracks)),
    [online, keptSongs, tracks]
  );
  const songAway = reach ? (track: { id: string }) => !reach.song(track.id) : undefined;
  const playingTrack = currentEntry(queue)?.track;
  const playingId = playingTrack?.id;
  // PAR-LYR-01: the automatic lookup keeps lyrics in the background; the playing song's are read again when it does, and
  // when the song enters or leaves the lookup's queue (PAR-LYR-06: "Looking for lyrics…" while it is in it).
  const [lyricsChanges, setLyricsChanges] = useState(0);
  useEffect(() => window.parrot.onLyricsChanged(() => setLyricsChanges((count) => count + 1)), []);
  // PAR-META-20: the albums the automatic cover pass still has to ask; their covers shimmer until it answers.
  const [coversWaiting, setCoversWaiting] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    void window.parrot.getCoversWaiting().then((ids) => setCoversWaiting(new Set(ids)));
    return window.parrot.onCoversWaiting((ids) => setCoversWaiting(new Set(ids)));
  }, []);
  // PAR-META-15: the automatic artist-photo lookup kept new photos; the opened library is read again to show them.
  useEffect(() => window.parrot.onLibraryChanged(() => void load(false)), []);
  // #2509: a publish's changes are applied to the library shown; a window that shows another version reads it whole.
  const shownLibrary = useRef(library);
  shownLibrary.current = library;
  useEffect(
    () =>
      window.parrot.onLibraryPatch((patch) => {
        const current = shownLibrary.current;
        if (!current || current.snapshotVersion !== patch.baseVersion) return void load(false);
        loadsStarted.current += 1;
        const started = loadsStarted.current;
        const next = applyParrotLibraryPatch(current, patch);
        shownLibrary.current = next;
        setLibrary(next);
        setSettlingArtists((settling) => (settling.size ? new Map([...settling].filter(([, from]) => from > started)) : settling));
      }),
    []
  );
  // PAR-LYR-05: a playing song never looked up (no row, nothing pending) is asked for at once, once, so its tab shows
  // "Looking for lyrics…" rather than an empty answer (PAR-META-20). PAR-COPY-01: the window never looks it up itself;
  // the automatic pass asks it next and keeps the answer in the library, which this tab then reads.
  const askedPlayingLyrics = useRef(new Set<string>());
  useEffect(() => {
    if (!playingId) return;
    let cancelled = false;
    void window.parrot.getLyrics(playingId).then((found) => {
      if (cancelled) return;
      setLyrics({ trackId: playingId, lyrics: found });
      if (found === null && !askedPlayingLyrics.current.has(playingId)) {
        askedPlayingLyrics.current.add(playingId);
        void window.parrot.wantLyrics(playingId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [playingId, library, lyricsChanges]);
  const fetchPlayingLyrics = (trackId: string) => {
    setLyricsFetch({ trackId, state: "busy" });
    void window.parrot.fetchLyrics(trackId).then(
      (result) => {
        if (!result.ok) {
          console.warn(`[parrot] lyrics fetch failed for song ${trackId}: ${result.error}`);
          setLyricsFetch({ trackId, state: "failed" });
          return;
        }
        setLyricsFetch({ trackId, state: result.outcome === "none" ? "none" : "idle" });
        if (result.lyrics) setLyrics({ trackId, lyrics: result.lyrics });
      },
      (error: unknown) => {
        console.warn(`[parrot] lyrics fetch failed for song ${trackId}: ${String(error)}`);
        setLyricsFetch({ trackId, state: "failed" });
      }
    );
  };
  const albumsById = useMemo(() => new Map((library?.albums ?? []).map((album) => [album.id, album])), [library]);
  const coverFor = (albumId: string) => albumsById.get(albumId);
  // PAR-PL-07: a playlist that keeps itself up to date holds the songs its filters keep, worked out on every read.
  // PAR-PERF-01: on the songs worker, with the open one's sort (not kept, it opens newest added first); while a new
  // answer is on its way the last full one stays.
  const smartContext = useMemo(() => ({ likedSongIds, genreIndex, songFields }), [likedSongIds, genreIndex, songFields]);
  const [smartSort, setSmartSort] = useState<{ id: string; sorted: ParrotSmartPlaylistSort } | null>(null);
  const openSmartSort = route.kind === "playlist" && smartSort?.id === route.id ? smartSort : null;
  const smartQueries = useMemo(() => {
    const queries = new Map<string, ParrotSongsQuery>();
    for (const playlist of library?.playlists ?? []) {
      if (!playlist.filters) continue;
      const query: ParrotSongsQuery = { kind: "smart", filters: playlist.filters };
      queries.set(parrotSongsQueryKey(query), query);
      if (openSmartSort?.id !== playlist.id) continue;
      const sorted: ParrotSongsQuery = { ...query, sorted: openSmartSort.sorted };
      queries.set(parrotSongsQueryKey(sorted), sorted);
    }
    return queries.size > 0 ? [...queries.values()] : null;
  }, [library, openSmartSort]);
  const smartRun = useParrotSongsQueries(parrotSongsView(), "smart-playlists", tracks, smartContext, smartQueries);
  const smartLists = useMemo(() => new Map(smartRun.done?.keys.map((key, at) => [key, smartRun.done!.lists[at]!])), [smartRun.done]);
  // PAR-PL-02 (#5510): Liked songs is listed first even before the first heart stores it, as on the phone.
  const playlists = useMemo(
    () =>
      withParrotLikedPlaylist(
        (library?.playlists ?? []).map((playlist) => {
          const list = playlist.filters && smartLists.get(parrotSongsQueryKey({ kind: "smart", filters: playlist.filters }));
          if (!list) return playlist;
          const trackIds = list.map((song) => song.id);
          return { ...playlist, trackIds, trackCount: trackIds.length };
        })
      ),
    [library, smartLists]
  );
  const smartFilterOptions = useParrotSongFilterOptions(tracks, genreIndex, songFields);
  const tracksById = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
  // A playlist's songs in its order; one no longer in the library is left out (as playlistEntries does).
  const playlistSongs = (playlist: ParrotPlaylist) => playlist.trackIds.flatMap((id) => tracksById.get(id) ?? []);
  /** Shows the edits at once, saves them into the encrypted library (PAR-PL-03), and puts the playlists back if the save fails. */
  const playlistEditor = useParrotPlaylistEditor<ParrotLibraryTrack>({
    playlists,
    save: async (edits: ParrotPlaylistEdit[]) => {
      const before = library ? { playlists: library.playlists, tags: library.tags } : null;
      if (!before) return { ok: false, error: "library not loaded" };
      setLibrary((current) => current && { ...current, ...applyPlaylistEditsLocally({ playlists: current.playlists, tags: current.tags }, edits, Date.now()) });
      const result = await window.parrot.editPlaylists(edits);
      if (result.ok) {
        setLibrary(result.library);
        return { ok: true };
      }
      setLibrary((current) => current && { ...current, ...before });
      return result;
    },
    t: (key, vars) => t(key as Parameters<Translate>[0], vars),
    detail: (playlist) => countText(language, t, "song", playlistSongs(playlist).length),
    notify: ({ level, title, message, titleKey, titleVars }) => notices.notify({ level, title: titleKey ? { key: titleKey, vars: titleVars } : title, message }),
    onCreated: (id) => open({ kind: "playlist", id }),
    onDeleted: (id) => {
      if (route.kind === "playlist" && route.id === id) back();
    },
  });
  const playlistName = playlistEditor.name;
  // PAR-PL-06: the tags line, By tag, a playlist's chips; opening a tag (By tag, the palette) shows its playlists.
  const tagsUi = useParrotPlaylistTags({
    tags: library?.tags ?? [],
    playlists,
    save: playlistEditor.save,
    t: (key, vars) => t(key as Parameters<Translate>[0], vars),
    playlistCount: (n) => countText(language, t, "playlist", n),
    onPlay: (ids) => play(ids.flatMap((id) => tracksById.get(id) ?? []), 0, false),
    onOpenPlaylists: () => {
      if (route.kind !== "playlists") open({ kind: "playlists" });
    },
    name: playlistName,
  });
  // UX-SEARCH-03: everything the one search finds, built only when the library changes (its index is built anew).
  const searchSource = useMemo<ParrotCentralSearchSource>(() => {
    const genreNameOf = new Map(genreLibrary.genres.map((genre) => [genre.id, genre.name]));
    return {
      artists: artists.map((artist) => ({ kind: "artist", id: artist.id, name: artist.name })),
      albums: albums.map((album) => ({ kind: "album", id: album.id, title: album.title, artistName: album.artistName, artistId: album.artistId })),
      songs: tracks.map((track) => ({ kind: "song", id: track.id, title: track.title, artistName: track.artistName, artistId: track.artistId, albumId: track.albumId, albumTitle: track.albumTitle })),
      playlists: playlists.map((playlist) => ({ kind: "playlist", id: playlist.id, name: playlistName(playlist) })),
      genres: genreLibrary.genres.map((genre) => ({
        kind: "genre",
        id: genre.id,
        name: genre.name,
        // Where it sits ("Electronic › Breakbeat"); Other has no name in the list.
        detail: genre.path.length > 1 ? genre.path.slice(0, -1).map((id) => genreNameOf.get(id) ?? t("genre.other")).join(" › ") : countText(language, t, "album", genre.albumCount),
      })),
      tags: (library?.tags ?? []).map((tag) => ({ kind: "tag", id: tag.id, name: tag.name, detail: countText(language, t, "playlist", tag.playlistIds.length) })),
      filters: parrotCentralSearchFilters(smartFilterOptions.decades, songFields, {
        decadeField: t("library.filterDecade"),
        decade: (decade) => t("library.decade", { decade }),
        yes: t("search.filter.yes"),
      }),
    };
    // playlistName follows `t`; listing it would build the index again on every render.
  }, [artists, albums, tracks, playlists, genreLibrary, library?.tags, smartFilterOptions.decades, songFields, language, t]);
  /** Shows the songs with only this filter on, in the user's sort (UX-SEARCH-03). */
  const applySearchFilter = (filter: ParrotCentralSearchFilter) => {
    const filters = filter.kind === "decade" ? { decade: filter.decade } : filter.kind === "pick" ? { picks: { [filter.fieldId]: [filter.option] } } : { yes: { [filter.fieldId]: true as const } };
    setLibraryPrefs("songs", { ...libraryPrefs.songs, filters });
    setView("songs");
    setGenresTab(false);
    go({ kind: "library" });
  };
  // The page's kind is listed first in the search's results.
  const searchPage: ParrotCentralSearchGroupKind | null =
    route.kind === "playlists" || route.kind === "playlist"
      ? "playlists"
      : route.kind === "album"
        ? "albums"
        : route.kind === "artist"
          ? "artists"
          : route.kind === "genre"
            ? "genres"
            : route.kind === "library"
              ? genresTab
                ? "genres"
                : view
              : null;
  const like = (track: { id: string }) => playlistEditor.heart(track.id);
  /** "Download everything" (Settings, OFFL-FILE-01) runs in the background: its end shows as a notice. */
  const notifyExport: ExportNotify = ({ key, outcome, title, message }) => notifyJob(key, outcome, title, message);
  useExportNotifications(language, notifyExport);
  /** A song row's end (PAR-PLAY-14): its offline mark (PAR-OFFL-01) and its heart (PAR-PL-04); the rest is its "…". */
  const songEnd = (track: ParrotLibraryTrack) => (
    <>
      <ParrotKeptMark state={keepState("song", track.id)} labels={{ kept: t("song.kept"), keeping: t("song.keeping") }} />
      {playlistEditor.heart(track.id, { size: "sm", testId: "song-like" })}
    </>
  );
  /**
   * A song row's "…" and right-click (PAR-PLAY-14), the shared list: Play next, Add to queue (PAR-CARD-02), Add to
   * playlist, Go to album, Go to artist (PAR-NAV-05), Keep offline (PAR-OFFL-01), Edit details (PAR-META-16), then
   * Delete from library (PAR-LIB-03) or, in a playlist, Remove from this playlist (PAR-PL-02).
   */
  const songMenu =
    (context: ParrotSongMenuContext, remove?: (track: ParrotLibraryTrack, index: number) => void) =>
    (track: ParrotLibraryTrack, index: number): ParrotMenuItem[] => {
      const entry = keptEntry("song", track.id);
      // A song a kept album or playlist holds: kept with it, not on its own (PAR-OFFL-01).
      const held = !entry && keptSongs.has(track.id);
      return parrotSongMenuItems(
        parrotSongActionList(t, track, context, {
          onPlayNext: () => enqueue([track], "next"),
          onAddToQueue: () => enqueue([track], "end"),
          onAddToPlaylist: () => playlistEditor.addTo([track]),
          onGoToAlbum: (id) => open({ kind: "album", id }),
          onGoToArtist: (id) => open({ kind: "artist", id }),
          keep: { label: held ? t("kept.held") : entry ? t("kept.remove") : t("kept.keep"), held, onToggle: () => void toggleKeep("song", track.id) },
          onEdit: () => void askEdit({ kind: "track", id: track.id }),
          onDelete: () => void askDelete({ kind: "track", id: track.id }, track.title),
          onRemoveFromPlaylist: remove ? () => remove(track, index) : undefined,
        }),
        Boolean(entry) || held
      );
    };
  /** Counts what the delete would remove, then asks (PAR-LIB-03). */
  const askDelete = async (target: ParrotManageTarget, title: string) => {
    const preview = await window.parrot.previewDelete(target);
    if (!preview.ok) {
      notices.notifyError(preview.error, { key: "manage.deleteFailed", vars: { reason: preview.error } }, { key: `delete-failed:${target.kind}:${target.id}` });
      return;
    }
    setRemoving({ target, title, trackCount: preview.trackCount });
  };
  const confirmDelete = async () => {
    if (!removing) return;
    const { target } = removing;
    setRemoving(null);
    const result = await window.parrot.deleteFromLibrary(target);
    if (!result.ok) {
      notices.notifyError(result.error, { key: "manage.deleteFailed", vars: { reason: result.error } }, { key: `delete-failed:${target.kind}:${target.id}` });
      return;
    }
    setLibrary(result.library);
    if ((route.kind === "album" || route.kind === "artist") && route.id === target.id) back();
  };
  const deleteBody = (pending: { target: ParrotManageTarget; trackCount: number }) =>
    pending.target.kind === "track"
      ? t("manage.deleteBody.track")
      : t(`manage.deleteBody.${pending.target.kind}.${new Intl.PluralRules(language).select(pending.trackCount) === "one" ? "one" : "other"}`, { count: pending.trackCount });
  /** Opens the edit dialog with the song's or the album's current details (PAR-META-16). */
  const askEdit = async (target: ParrotManageTarget & { kind: "track" | "album" }, coverUrl: string | null = null) => {
    const values = await window.parrot.getEditValues(target);
    if (!values) {
      notices.notifyError(target.id, { key: "manage.saveFailed", vars: { reason: "not found" } }, { key: `save-failed:${target.kind}:${target.id}` });
      return;
    }
    setEditError(null);
    const fields = parrotEditFields(values);
    setEditing({ target, fields, current: fields, coverUrl });
  };
  // PAR-META-18: the fields' connected autocomplete; PAR-LYR-05: the dialog's Lyrics section. Nothing is saved before Save.
  const editSuggest = useEditSuggest({ artists, albums, tracks: library?.tracks ?? [] });
  const editLyricsSection = useEditLyrics({
    target: editing?.target ?? null,
    songIds: editing?.target.kind === "album" ? tracks.filter((track) => track.albumId === editing.target.id).map((track) => track.id) : [],
    lyricsChanges,
  });
  // PAR-LYR-10: the user's own lyrics editor and Remove (PAR-LYR-11).
  const ownLyrics = useOwnLyrics({
    t,
    tracks,
    playingId,
    playing,
    clock,
    onSeek: (ms) => seekRef.current?.(ms),
    onToggle: () => toggleRef.current?.(),
    onPlaySong: (trackId) => {
      const track = tracks.find((row) => row.id === trackId);
      if (track) play([track], 0);
    },
  });
  // PAR-LYR-10: the song's "Add lyrics" / "Edit lyrics" opens the editor over the dialog.
  const editLyrics =
    editLyricsSection?.kind === "track" && editing ? { ...editLyricsSection, onEditOwn: () => void ownLyrics.openEditor(editing.target.id) } : editLyricsSection;
  // PAR-FIELD-01 / PAR-FIELD-02: a song's "More options" opens with its tempo and its values for the user's fields. It is
  // read when the dialog opens: a tempo measured in the background meanwhile must not read as the user clearing it.
  const editMore = useMemo(() => {
    const track = editing?.target.kind === "track" ? tracksById.get(editing.target.id) : undefined;
    return track
      ? {
          defs: songFields,
          values: track.fields,
          bpm: track.bpm,
          bpmSource: track.bpmSource,
          counts: parrotSongFieldValueCounts(library?.tracks ?? []),
          labels: parrotSongMoreLabels(t, language),
        }
      : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tracksById on purpose: see above.
  }, [editing, songFields, t, language]);
  const saveEdit = async (fields: ParrotEditFields, cover: ParrotCoverInput | null, more?: ParrotSongMoreEdit) => {
    if (!editing) return;
    const { target } = editing;
    setEditBusy(true);
    setEditError(null);
    const result = await window.parrot.editDetails(
      { ...parrotEditTarget(target, fields), ...(more && target.kind === "track" ? { more } : {}) },
      target.kind === "album" ? cover : null
    );
    setEditBusy(false);
    if (!result.ok) {
      setEditError(t("manage.saveFailed", { reason: result.error }));
      return;
    }
    setLibrary(result.library);
    setEditing(null);
  };
  /** Opens the artist dialog with the artist's current name and photo (PAR-META-31). */
  const askEditArtist = async (id: string) => {
    const values = await window.parrot.getArtistEditValues(id);
    if (!values) {
      notices.notifyError(id, { key: "manage.saveFailed", vars: { reason: "not found" } }, { key: `save-failed:artist:${id}` });
      return;
    }
    setEditError(null);
    setEditingArtist({ id, ...values });
  };
  // PAR-META-31: a new photo goes as the cover beside the edit; "automatic" hands the artist back to the fetch.
  const saveArtist = async (name: string, picture: ParrotArtistPictureChoice) => {
    if (!editingArtist) return;
    setEditBusy(true);
    setEditError(null);
    const result = await window.parrot.editDetails(
      { kind: "artist", id: editingArtist.id, edit: { name, ...(picture === "automatic" ? { picture: "automatic" as const } : {}) } },
      picture && picture !== "automatic" ? picture : null
    );
    setEditBusy(false);
    if (!result.ok) {
      setEditError(t("manage.saveFailed", { reason: result.error }));
      return;
    }
    setLibrary(result.library);
    setEditingArtist(null);
  };
  const coverTooLarge = t("manage.coverTooLarge", { max: String(COVER_MAX_BYTES / 2 ** 20) });

  // Every song that starts goes to the front of this computer's history; the next save carries it to the library.
  const playingKey = currentEntry(queue)?.key;
  useEffect(() => {
    if (playingTrack) saveHistory((current) => recordPlay(current, playingTrack, Date.now()));
  }, [playingKey]);

  const open = (next: Route) => {
    setPrevious((stack) => [...stack, route]);
    setRoute(next);
  };
  const back = () => {
    setRoute(previous.at(-1) ?? { kind: "home" });
    setPrevious((stack) => stack.slice(0, -1));
  };
  const go = (next: Route) => {
    setPrevious([]);
    setRoute(next);
  };
  // UX-CRASH-02: an album, artist or playlist deleted elsewhere (phone, web player, another computer) while its page is
  // open says so and goes back, instead of an empty page shell. Only once the library is read: before that, the page
  // is waiting, not gone. A genre that is gone already shows the Genres gallery (PAR-LIB-07).
  const goneNotice: ScreenNoticeKey | null =
    library === null
      ? null
      : route.kind === "album" && !albums.some((row) => row.id === route.id)
        ? "albumGone"
        : route.kind === "artist" && !artists.some((row) => row.id === route.id)
          ? "artistGone"
          : route.kind === "playlist" && !playlists.some((row) => row.id === route.id)
            ? "playlistGone"
            : null;
  const screenPath = parrotScreenPath(parrotScreenOf(route, genresTab ? "genres" : view));
  useLeaveGoneScreen({
    gone: goneNotice !== null,
    path: screenPath,
    shape: parrotScreenShape(screenPath),
    notice: () => {
      if (goneNotice) showScreenNotice(language, goneNotice);
    },
    leave: back,
  });
  // UX-CRASH-03: the page area (not the top bar, the founder banner or the player) is watched once it settles; blank,
  // or only its wait for 60 s, is logged at ERROR and left for the screen before it, the one above it, or Home.
  const screenRootRef = useRef<HTMLDivElement>(null);
  const goToScreen = (path: string) => {
    const before = previous.at(-1);
    if (before && parrotScreenPath(parrotScreenOf(before, genresTab ? "genres" : view)) === path) {
      console.info("[screen] fallback: back to the previous screen", { shape: parrotScreenShape(path) });
      back();
      return;
    }
    const screen = parrotScreenOfPath(path) ?? { kind: "home" };
    console.info("[screen] fallback: going to", { shape: parrotScreenShape(path) });
    if (screen.kind === "library") {
      setGenresTab(screen.list === "genres");
      if (screen.list !== "genres") setView(screen.list);
      go({ kind: "library" });
    } else if (screen.kind === "settings") go({ kind: "settings" });
    else go(screen);
  };
  useScreenFallback({
    rootRef: screenRootRef,
    path: screenPath,
    shapeOf: parrotScreenShape,
    parentOf: parrotParentScreen,
    home: PARROT_HOME_SCREEN,
    notice: () => showScreenNotice(language, "screenEmpty"),
    go: goToScreen,
  });
  const play = (list: ParrotLibraryTrack[], index: number, shuffle = queue.shuffle) => {
    setStartAt(null);
    setQueue((current) => startQueue(list, index, { ...current, shuffle }));
  };
  const playAlbum = (albumId: string, entry: HistoryAlbum | null, shuffle: boolean) => {
    const start = homeAlbumStart(tracks, albumId, entry, shuffle);
    const next = startQueue(start.tracks, start.index, { ...queue, shuffle });
    setQueue(next);
    const first = currentEntry(next);
    setStartAt(start.startMs > 0 && first ? { key: first.key, ms: start.startMs } : null);
  };
  /** "Jump back in"'s Resume (PAR-HOME-01): the last queue back as it was, its song from where it stopped. */
  const resumeQueue = (restored: RestoredQueue<ParrotLibraryTrack>) => {
    // The entries get keys after the ones already used, so the player sees a new song to load.
    const rekeyed = restoreQueue(savedQueue, tracks, queue.nextKey) ?? restored;
    const first = currentEntry(rekeyed.queue);
    console.info("[parrot-last-queue] resume", { songs: rekeyed.queue.entries.length, position: rekeyed.queue.position, trackId: rekeyed.track.id, startMs: rekeyed.startMs, shuffle: rekeyed.queue.shuffle, repeat: rekeyed.queue.repeat });
    setQueue(rekeyed.queue);
    setStartAt(rekeyed.startMs > 0 && first ? { key: first.key, ms: rekeyed.startMs } : null);
  };
  /**
   * Play next ("next") or Add to queue ("end"): a song is in Up next at most once (PAR-CARD-02), so the songs already
   * playing or up next are left out, and when none is left the usual short notice says so.
   */
  const enqueue = (songs: ParrotLibraryTrack[], where: "next" | "end") => {
    const add = where === "next" ? playNext : addToQueue;
    if (songs.length > 0 && newToUpNext(queue, songs, songId).length === 0) toast.info(t("card.alreadyInUpNext"));
    setQueue((current) => add(current, songs, songId));
  };
  // A card's Play, Shuffle, Play next and Add to queue (PAR-CARD-01) on the same queue as the rest of the app.
  const cardPlayer: ParrotCardPlayer<ParrotLibraryTrack> = {
    play: (songs) => play(songs, 0, false),
    shuffle: (songs) => {
      setStartAt(null);
      setQueue((current) => shuffleQueue(songs, current));
    },
    playNext: (songs) => enqueue(songs, "next"),
    addToQueue: (songs) => enqueue(songs, "end"),
  };
  /** PAR-LIB-12: the album's song list from our music library; the page reloads on the library change event. */
  const refreshAlbumSongs = async (albumId: string) => {
    const { outcome, songs } = await window.parrot.refreshAlbumSongs(albumId).catch((error: unknown) => {
      console.error("[album-refresh] refresh failed", albumId, error);
      return { outcome: "failed" as const, songs: 0 };
    });
    const key = `album-refresh:${albumId}`;
    if (outcome === "refreshed") {
      const plural = new Intl.PluralRules(language).select(songs) === "one" ? "one" : "other";
      notices.notify({ key, level: "success", message: { key: `manage.refreshDone.${plural}`, vars: { count: songs } } });
    } else if (outcome === "unchanged") notices.notify({ key, level: "info", message: { key: "manage.refreshUnchanged" } });
    else if (outcome === "not-found") notices.notify({ key, level: "info", message: { key: "manage.refreshNotFound" } });
    else notices.notify({ key, level: "error", message: { key: "manage.refreshFailed" } });
  };
  /** `onRefreshSongs` only on the album page (PAR-LIB-12), never on the cards. */
  const albumControls = (album: { id: string; artistId: string; title?: string; coverUrl?: string | null }, more: ParrotMenuItem[] = [], onRefreshSongs?: () => void) =>
    parrotCardControls(
      t,
      () => tracks.filter((track) => track.albumId === album.id),
      cardPlayer,
      {
        onGoToArtist: album.artistId ? () => open({ kind: "artist", id: album.artistId }) : undefined,
        onAddToPlaylist: playlistEditor.addTo,
        onEdit: () => void askEdit({ kind: "album", id: album.id }, album.coverUrl ?? null),
        onRefreshSongs,
      },
      more
    );
  const artistControls = (artist: { id: string }) =>
    parrotCardControls(t, () => tracks.filter((track) => track.artistId === artist.id), cardPlayer, {
      onAddToPlaylist: playlistEditor.addTo,
      onEdit: () => void askEditArtist(artist.id),
    });
  // PAR-PL-06: "Edit tags…" after the play entries, then the page's "Rename…" and "Delete…", on every playlist tile.
  const playlistControls = (playlist: ParrotPlaylist) =>
    parrotCardControls(t, () => playlistSongs(playlist), cardPlayer, {}, [tagsUi.editTagsItem(playlist), ...playlistEditor.menuItems(playlist)]);
  const toolbarLabels = parrotLibraryToolbarLabels(t);
  // PAR-LIB-08: album, playlist, genre and artist pages' song lists, their columns kept per kind of page.
  const pageSongList = useParrotPageSongLists(toolbarLabels, songFields);
  const songLabels = {
    song: t("library.song"),
    artist: t("library.artist"),
    album: t("library.album"),
    time: t("library.time"),
    unknownArtist: t("library.unknownArtist"),
    play: (title: string) => t("library.playSong", { title }),
    pause: (title: string) => t("library.pauseSong", { title }),
    unidentified: t("library.unidentified"),
    more: (title: string) => t("song.more", { title }),
  };

  const playlistTiles = (list = playlists) => (
    <ParrotTileGrid testId="library-playlists">
      {list.map((playlist) => {
        const songs = playlistSongs(playlist);
        return (
          <ParrotPlaylistTile
            key={playlist.id}
            id={playlist.id}
            name={playlistName(playlist)}
            smartLabel={isSmartPlaylist(playlist) ? t("playlists.updatesItself") : undefined}
            liked={isLikedPlaylist(playlist.id)}
            detail={countText(language, t, "song", songs.length)}
            tags={tagsUi.stamps(playlist.id)}
            onOpen={() => open({ kind: "playlist", id: playlist.id })}
            unavailable={reach ? !reach.playlist(songs.map((song) => song.id)) : false}
            controls={songs.length > 0 ? playlistControls(playlist) : undefined}
            testId="library-playlist"
          />
        );
      })}
      {playlistEditor.newTile}
    </ParrotTileGrid>
  );

  // PAR-UP-07: what the running import is still adding or fetching.
  const importingAlbums = new Set(importStatus?.importingAlbums ?? []);
  const fetchingArtists = new Set(importStatus?.fetchingArtists ?? []);
  const albumImporting = (album: (typeof albums)[number]) => importingAlbums.has(album.id);
  // PAR-META-20: a cover still on its way (the import, or the automatic cover pass) shimmers; none means "no cover".
  const albumCoverFetching = (albumId: string) => !coverFor(albumId)?.coverUrl && (importingAlbums.has(albumId) || coversWaiting.has(albumId));
  const artistFetching = (artist: (typeof artists)[number]) =>
    !artist.pictureUrl && (fetchingArtists.has(artist.id) || settlingArtists.has(artist.id) || coversWaiting.has(artist.id));
  const albumTile = (album: (typeof albums)[number]) => {
    const playingHere = playingTrack?.albumId === album.id;
    return (
      <ParrotAlbumTile
        key={album.id}
        album={album}
        src={album.coverThumbUrl}
        unknownArtist={t("library.unknownArtist")}
        playing={playingHere}
        animated={playingHere && playing}
        onOpen={() => open({ kind: "album", id: album.id })}
        onOpenArtist={album.artistId ? () => open({ kind: "artist", id: album.artistId! }) : undefined}
        unavailable={reach ? !reach.album(album.id) : false}
        controls={albumControls(album)}
        importing={albumImporting(album) ? t("addMusic.importingAlbum") : null}
        fetching={albumCoverFetching(album.id)}
        testId="library-album"
      />
    );
  };
  // PAR-PERF-01: only the rows of tiles on screen mount, so a library of thousands of albums opens without a freeze.
  const albumTiles = (list: typeof albums) => (
    <WindowedTileGrid {...TILE_GRID} minRem={PARROT_TILE_REM.album} testId="library-albums" items={list} tile={albumTile} />
  );
  const genreLabels: ParrotGenreLabels = {
    genres: t("library.genres"),
    other: t("genre.other"),
    kicker: t("genre.kicker"),
    albums: (n) => countText(language, t, "album", n),
    detail: (albumCount, songCount) => `${countText(language, t, "album", albumCount)} · ${countText(language, t, "song", songCount)}`,
    subgenres: t("genre.subgenres"),
    albumsHeading: t("library.albums"),
    songsHeading: t("library.songs"),
    empty: t("genre.empty"),
  };
  const genreCover = (albumId: string) => coverFor(albumId)?.coverThumbUrl ?? coverFor(albumId)?.coverUrl;
  /** Opens a genre's page; the empty path is the Genres tab itself. */
  const openGenre = (path: string[]) => {
    if (path.length === 0) {
      setGenresTab(true);
      go({ kind: "library" });
    } else open({ kind: "genre", path });
  };
  // PAR-NAV-05: an artist or album named on a song row opens its page.
  const nameLinks: ParrotNameLinks = { onOpenArtist: (id) => open({ kind: "artist", id }), onOpenAlbum: (id) => open({ kind: "album", id }) };

  const libraryPage = () => {
    if (content === "empty") return <EmptyMusicLibrary t={t} onAddMusic={() => setAddOpen(true)} onAddFolder={() => void pickAndScan("folders")} />;
    const totals = { albums: { kind: "album" as const, n: albums.length }, artists: { kind: "artist" as const, n: artists.length }, songs: { kind: "song" as const, n: tracks.length } };
    // PAR-LIB-06: the quiet counts; with a filter on, how many of the open tab's are shown. The Genres tab has no
    // filter, so it always shows the library's counts.
    const counts =
      shown.filtered && !genresTab
        ? [{ n: shown.shownCount, text: t("library.shownOf", { shown: shown.shownCount, total: countText(language, t, totals[view].kind, totals[view].n) }) }]
        : [totals.albums, totals.songs, totals.artists].map(({ kind, n }) => ({ n, text: countText(language, t, kind, n) }));
    const list = genresTab ? "genres" : view;
    return (
      <section>
        <ParrotLibraryToolbar
          songFields={shown.songFields}
          tab={view}
          onTab={(next) => {
            setGenresTab(false);
            setView(next);
          }}
          genresTab={{ label: t("library.genres"), open: genresTab, onOpen: () => setGenresTab(true) }}
          counts={counts}
          language={language}
          prefs={shown.prefs}
          onPrefs={shown.setPrefs}
          genres={shown.genres}
          decades={shown.decades}
          rangeBounds={shown.rangeBounds}
          labels={toolbarLabels}
          // PAR-PL-07: Songs with filters on saves them as a playlist that keeps itself up to date.
          onSaveAsPlaylist={() =>
            playlistEditor.saveSmart(
              shown.prefs.filters,
              parrotSmartPlaylistName(shown.prefs.filters, shown.songFields, (key, vars) => t(key as Parameters<Translate>[0], vars))
            )
          }
          // The page scrolls inside <main>, whose 32px top padding the sticky top counts from: -32 pins the row flush
          // under the top bar.
          pinTop={-32}
          className="-mx-10 -mt-4 mb-4 px-10"
        />
        {/* UX-CRASH-01: a crashing list blanks only itself; the row keeps working and switching clears it;
            "Try again" reads the library afresh first. */}
        <RenderBoundary name={`library-list:${list}`} resetKey={list} onRetry={() => load(true)}>
          {() => genresTab ? (
            <ParrotGenreGallery tiles={genreLibrary.tiles} labels={genreLabels} coverSrc={genreCover} onOpen={(id) => openGenre([id])} />
          ) : shown.songsPending && view === "songs" ? (
            <LibraryLoading label={t("library.loading")} />
          ) : shown.shownCount === 0 ? (
            <p className="text-muted-foreground" data-testid="library-no-match">
              {t("library.noFilterMatch")}
            </p>
          ) : view === "albums" ? (
            albumTiles(shown.shownAlbums)
          ) : view === "artists" ? (
            <WindowedTileGrid
              {...TILE_GRID}
              minRem={PARROT_TILE_REM.artist}
              testId="library-artists"
              items={shown.shownArtists}
              tile={(artist) => (
                <ParrotArtistTile
                  key={artist.id}
                  id={artist.id}
                  src={artist.pictureThumbUrl}
                  name={artist.name}
                  detail={`${countText(language, t, "album", artist.albumCount)} · ${countText(language, t, "song", artist.trackCount)}`}
                  onOpen={() => open({ kind: "artist", id: artist.id })}
                  unavailable={reach ? !reach.artist(artist.id) : false}
                  controls={artistControls(artist)}
                  fetching={artistFetching(artist)}
                  testId="library-artist"
                />
              )}
            />
          ) : (
            <ParrotSongList
              tracks={shown.shownSongs}
              playingId={playingTrack?.id}
              playing={playing}
              showAlbum
              labels={songLabels}
              columns={parrotSongColumnsControl(shown.prefs, shown.setPrefs, toolbarLabels, shown.songFields)}
              onPlay={(i) => play(shown.shownSongs, i)}
              onToggle={() => toggleRef.current?.()}
              actions={songEnd}
              menu={songMenu({ kind: "list" })}
              unavailable={songAway}
              links={nameLinks}
            />
          )}
        </RenderBoundary>
      </section>
    );
  };

  const page = () => {
    if (route.kind === "settings") {
      return (
        <SettingsPage
          key={route.visit ?? 0}
          initialSection={route.section}
          profileStore={profileStore}
          profilesStartWith={route.addProfile ? "add" : undefined}
          t={t}
          email={state.user?.email ?? ""}
          userId={userId}
          language={language}
          onState={onState}
          onPlan={() => setPlanOpen(true)}
          planOpen={planOpen}
          onPair={() => setPairOpen(true)}
          onFeedback={() => setFeedbackOpen(true)}
          onTour={() => {
            startDesktopTour();
            go({ kind: "home" });
          }}
          onRefresh={() => void load(true)}
          onSignOut={() => void requestSignOut()}
          describeKept={(kind, id) => {
            if (kind === "album") {
              const album = albums.find((item) => item.id === id);
              return album ? { title: album.title, subtitle: album.artistName, imagePath: album.coverThumbUrl ?? album.coverUrl } : null;
            }
            if (kind === "playlist") {
              const playlist = playlists.find((item) => item.id === id);
              return playlist ? { title: playlistName(playlist) } : null;
            }
            const track = library?.tracks.find((item) => item.id === id);
            const cover = track ? coverFor(track.albumId) : undefined;
            return track ? { title: track.title, subtitle: track.artistName, imagePath: cover?.coverThumbUrl ?? cover?.coverUrl } : null;
          }}
        />
      );
    }
    // Not opened yet: the loading screen above stands in for the page (UX-WAIT-04).
    if (!library) return null;
    if (route.kind === "home") {
      return (
        <ClockedHome
          t={t}
          language={language}
          albums={albums}
          artists={artists}
          content={content}
          tracks={tracks}
          history={accountHistory}
          playingTrack={playingTrack}
          playing={playing}
          clock={clock}
          onToggle={() => toggleRef.current?.()}
          onOpenAlbum={(id) => open({ kind: "album", id })}
          onOpenArtist={(id) => open({ kind: "artist", id })}
          onPlayAlbum={playAlbum}
          savedQueue={savedQueue}
          onResumeQueue={resumeQueue}
          albumControls={albumControls}
          artistControls={artistControls}
          albumImporting={albumImporting}
          albumCoverFetching={albumCoverFetching}
          artistFetching={artistFetching}
          onAddMusic={() => setAddOpen(true)}
          onAddFolder={() => void pickAndScan("folders")}
          onSeeAll={(next, sort) => {
            // "See all" shows every album in that order, so a filter left on from before is cleared (PAR-HOME-01).
            if (sort) setLibraryPrefs("albums", { sort, filters: {} });
            setView(next);
            setGenresTab(false);
            go({ kind: "library" });
          }}
        />
      );
    }
    if (route.kind === "nowPlaying") {
      if (!playingTrack) return null;
      const album = coverFor(playingTrack.albumId);
      return (
        <div className="flex min-h-0 flex-1 flex-col">
        <ClockedNowPlaying
          like={like(playingTrack)}
          back={{ label: t("back"), onClick: back }}
          track={playingTrack}
          lyrics={lyrics?.trackId === playingTrack.id ? lyrics.lyrics : undefined}
          ownLyrics={{
            onEdit: () => void ownLyrics.openEditor(playingTrack.id),
            onRemove: () => void ownLyrics.remove(playingTrack.id),
            labels: { add: t("lyrics.add"), edit: t("lyrics.edit"), remove: t("lyrics.remove") },
          }}
          fetchLyrics={{
            state: lyricsFetch?.trackId === playingTrack.id ? lyricsFetch.state : "idle",
            onFetch: () => fetchPlayingLyrics(playingTrack.id),
            labels: {
              body: t("nowPlaying.fetchLyricsBody"),
              button: t("nowPlaying.fetchLyrics"),
              none: t("nowPlaying.fetchLyricsNone"),
              failed: t("nowPlaying.fetchLyricsFailed"),
            },
          }}
          clock={clock}
          onSeek={(ms) => seekRef.current?.(ms)}
          coverSrc={album?.coverUrl}
          coverFetching={albumCoverFetching(playingTrack.albumId)}
          playing={playing}
          tab={route.tab}
          onTab={(tab) => setRoute({ kind: "nowPlaying", tab })}
          entries={queue.entries}
          position={queue.position}
          onJump={(index) => setQueue((current) => jumpTo(current, index))}
          onToggle={() => toggleRef.current?.()}
          coverFor={(albumId) => coverFor(albumId)?.coverThumbUrl}
          onOpenAlbum={() => open({ kind: "album", id: playingTrack.albumId })}
          onOpenArtist={(id) => open({ kind: "artist", id })}
          labels={{
            lyrics: t("player.lyrics"),
            queue: t("nowPlaying.upNext"),
            about: t("nowPlaying.about"),
            noLyricsTitle: t("nowPlaying.noLyricsTitle"),
            noLyricsBody: t("nowPlaying.noLyricsBody"),
            noLyricsFoundTitle: t("nowPlaying.noLyricsFoundTitle"),
            noLyricsFoundBody: t("nowPlaying.noLyricsFoundBody"),
            searchingLyricsTitle: t("nowPlaying.searchingLyricsTitle"),
            searchingLyricsBody: t("nowPlaying.searchingLyricsBody"),
            nothingNext: t("nowPlaying.nothingNext"),
            nowPlaying: t("nowPlaying.now"),
            aboutRows: [
              { label: t("library.album"), value: playingTrack.albumTitle, onOpen: () => open({ kind: "album", id: playingTrack.albumId }) },
              {
                label: t("library.artist"),
                value: playingTrack.artistName || t("library.unknownArtist"),
                onOpen: playingTrack.artistId ? () => open({ kind: "artist", id: playingTrack.artistId! }) : undefined,
              },
              { label: t("nowPlaying.track"), value: playingTrack.number ? String(playingTrack.number) : "" },
              { label: t("nowPlaying.year"), value: album?.year ? String(album.year) : "" },
              { label: t("nowPlaying.length"), value: playingTrack.durationMs ? formatDuration(playingTrack.durationMs) : "" },
              { label: t("nowPlaying.format"), value: playingTrack.mime ? copyFormatName(playingTrack.mime) : "" },
            ].filter((row) => row.value),
          }}
        />
        </div>
      );
    }
    if (route.kind === "genre") {
      // PAR-LIB-07: a genre's page holds its own music and that of every genre under it. A path the library no longer
      // leads to (its last album deleted) shows the Genres tab instead.
      const genre = genreLibrary.page(route.path);
      if (!genre) {
        console.info("[parrot-genres] genre page gone: back to the Genres tab", JSON.stringify({ path: route.path }));
        return (
          <section>
            <ParrotGenreGallery tiles={genreLibrary.tiles} labels={genreLabels} coverSrc={genreCover} onOpen={(id) => openGenre([id])} />
          </section>
        );
      }
      const genreList = pageSongList("genre", `genre:${route.path.join("/")}`);
      const songs = sortParrotPageSongs(
        genre.songIds.flatMap((id) => tracksById.get(id) ?? []),
        genreList.order
      );
      const genreAlbums = genre.albumIds.flatMap((id) => albumsById.get(id) ?? []);
      return (
        <ParrotGenrePageView
          key={route.path.join("/")}
          page={genre}
          labels={genreLabels}
          coverSrc={genreCover}
          onOpen={openGenre}
          actions={
            <div className="flex items-center gap-2.5">
              <PlayAll t={t} disabled={songs.length === 0} onClick={() => play(songs, 0, false)} />
              <Button variant="secondary" disabled={songs.length === 0} onClick={() => cardPlayer.shuffle(songs)} data-testid="genre-shuffle">
                <Shuffle className="mr-2 h-4 w-4" aria-hidden />
                {t("card.shuffle")}
              </Button>
            </div>
          }
          albums={albumTiles(genreAlbums)}
          songs={
            <ParrotSongList
              tracks={songs}
              playingId={playingTrack?.id}
              playing={playing}
              showAlbum
              columns={genreList.columns}
              labels={songLabels}
              onPlay={(i) => play(songs, i)}
              onToggle={() => toggleRef.current?.()}
              actions={songEnd}
              menu={songMenu({ kind: "list" })}
              unavailable={songAway}
              links={nameLinks}
            />
          }
        />
      );
    }
    if (route.kind === "album") {
      const album = albums.find((row) => row.id === route.id);
      const albumList = pageSongList("album", `album:${route.id}`);
      // Played, shuffled and liked as shown: in the order a click on a column's name picked, else track order.
      const songs = sortParrotPageSongs(
        tracks.filter((track) => track.albumId === route.id),
        albumList.order
      );
      const playingHere = playingTrack?.albumId === route.id;
      // UX-JOBS-02: the imports that touched this album, under a Jobs tab like a Badger title's; no tabs without one.
      const albumJobs = (importJobs ?? []).filter((job) => job.albumIds?.includes(route.id));
      const jobsTab = albumJobs.length > 0 && albumJobsOpen === route.id;
      return (
        <section data-testid="library-album-page">
          <ParrotBackButton label={t("back")} onClick={back} />
          <ParrotPageHeader
            cover={<ParrotAlbumPageCover id={route.id} src={album?.coverUrl} fetching={albumCoverFetching(route.id)} title={album?.title} playing={playingHere} animated={playingHere && playing} />}
            kicker={t("library.album")}
            title={album?.title}
            titleTestId="album-title"
            detail={
              <>
                <ParrotNameLink
                  className="font-semibold text-foreground"
                  testId="album-artist-link"
                  onOpen={album?.artistId ? () => open({ kind: "artist", id: album.artistId! }) : undefined}
                >
                  {album?.artistName || t("library.unknownArtist")}
                </ParrotNameLink>
                {album?.year ? ` · ${album.year}` : ""} · {countText(language, t, "song", songs.length)}
                {keptLine("album", route.id)}
              </>
            }
            actions={
              <div className="flex items-center gap-2.5">
                <PlayAll t={t} disabled={songs.length === 0} onClick={() => play(songs, 0)} />
                <Button variant="secondary" disabled={songs.length === 0} onClick={() => cardPlayer.shuffle(songs)} data-testid="album-shuffle">
                  <Shuffle className="mr-2 h-4 w-4" aria-hidden />
                  {t("card.shuffle")}
                </Button>
                {playlistEditor.heartAll(songs, { testId: "album-like" })}
                <ParrotAlbumMenu
                  controls={albumControls(album ?? { id: route.id, artistId: "" }, [
                    { id: "keep", label: keptEntry("album", route.id) ? t("kept.remove") : t("kept.keep"), icon: <Download className="h-4 w-4" />, onSelect: () => void toggleKeep("album", route.id), separatorBefore: true },
                    { id: "delete", label: t("manage.delete"), icon: <Trash2 className="h-4 w-4" />, destructive: true, onSelect: () => void askDelete({ kind: "album", id: route.id }, album?.title ?? "") },
                  ], () => void refreshAlbumSongs(route.id))}
                />
              </div>
            }
          />
          {albumJobs.length > 0 ? (
            <MediaDetailTabs
              label={t("album.tabs.label")}
              active={jobsTab ? "jobs" : "songs"}
              onChange={(tab) => setAlbumJobsOpen(tab === "jobs" ? route.id : null)}
              tabs={[
                { id: "songs", label: t("album.tabs.songs") },
                {
                  id: "jobs",
                  label: t("jobs.title"),
                  icon: albumJobs.some((job) => job.status.running) ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : undefined,
                },
              ]}
            />
          ) : null}
          {jobsTab ? (
            <div className="mt-6" data-testid="album-jobs">
              <ParrotImportJobList t={t} language={language} jobs={albumJobs} onReview={reviewImport} variant="row" />
            </div>
          ) : (
            // The album's songs the user does not have sit greyed between them, never played (PAR-LIB-05); in track
            // order only, so they leave while a column order runs and come back with track order.
            <ParrotSongList
              tracks={songs}
              rows={albumList.order ? undefined : albumPageRows(songs, album?.tracklist)}
              playingId={playingTrack?.id}
              playing={playing}
              showAlbum={false}
              labels={songLabels}
              columns={albumList.columns}
              onPlay={(i) => play(songs, i)}
              onToggle={() => toggleRef.current?.()}
              actions={songEnd}
              menu={songMenu({ kind: "album", albumId: route.id })}
              unavailable={songAway}
              links={nameLinks}
            />
          )}
          <ParrotAlsoBy
            title={t("album.alsoBy", { artist: album?.artistName ?? "" })}
            albums={album?.artistId ? albums.filter((other) => other.artistId === album.artistId && other.id !== album.id) : []}
            tile={albumTile}
          />
        </section>
      );
    }
    if (route.kind === "artist") {
      const artist = artists.find((row) => row.id === route.id);
      const artistAlbums = albums.filter((album) => album.artistId === route.id);
      const artistList = pageSongList("artist", `artist:${route.id}`);
      // PAR-LIB-11: played as shown: in album order (oldest album first, then disc and track), or a column's order.
      const songs = sortParrotPageSongs(
        sortParrotArtistSongs(
          tracks.filter((track) => track.artistId === route.id),
          albums
        ),
        artistList.order
      );
      const songsTab = artistSongsOpen === route.id;
      return (
        <section data-testid="library-artist-page">
          <ParrotBackButton label={t("back")} onClick={back} />
          <ParrotPageHeader
            cover={
              <ParrotArtistPageCover
                id={route.id}
                src={artist?.pictureUrl}
                credit={artist?.pictureCredit}
                creditLabel={(author, licence) => t("library.photoCredit", { author, licence })}
                fetching={artist ? artistFetching(artist) : false}
              />
            }
            kicker={t("library.artist")}
            title={artist?.name}
            titleTestId="artist-title"
            detail={`${countText(language, t, "album", artistAlbums.length)} · ${countText(language, t, "song", songs.length)}`}
            actions={
              <div className="flex items-center gap-2.5">
                <PlayAll t={t} disabled={songs.length === 0} onClick={() => play(songs, 0)} />
                <DeleteButton t={t} onClick={() => void askDelete({ kind: "artist", id: route.id }, artist?.name ?? "")} />
                {/* PAR-META-31: the artist card's menu without Play, which the page shows as a button. */}
                <ParrotMenu
                  label={t("card.more")}
                  items={artistControls({ id: route.id }).actions.filter((action) => action.id !== "play")}
                  testId="artist-menu"
                />
              </div>
            }
          />
          <ParrotPageTabs
            label={t("artist.tabs.label")}
            active={songsTab ? "songs" : "albums"}
            onChange={(tab) => setArtistSongsOpen(tab === "songs" ? route.id : null)}
            tabs={[
              { id: "albums", label: t("library.albums"), count: artistAlbums.length, testId: "artist-tab-albums" },
              { id: "songs", label: t("library.songs"), count: songs.length, testId: "artist-tab-songs" },
            ]}
            testId="artist-tabs"
          />
          {songsTab ? (
            <ParrotSongList
              tracks={songs}
              playingId={playingTrack?.id}
              playing={playing}
              showAlbum
              labels={songLabels}
              columns={artistList.columns}
              lead={{ heading: t("artist.songs.number"), number: (track) => track.number, coverSrc: (track) => coverFor(track.albumId)?.coverUrl }}
              onPlay={(i) => play(songs, i)}
              onToggle={() => toggleRef.current?.()}
              actions={songEnd}
              menu={songMenu({ kind: "artist", artistId: route.id })}
              unavailable={songAway}
              links={nameLinks}
              testId="artist-songs"
            />
          ) : (
            albumTiles(artistAlbums)
          )}
        </section>
      );
    }
    if (route.kind === "playlists") {
      return (
        <section data-testid="playlists-page">
          {playlists.length <= 1 && (
            <p className="mb-6 text-muted-foreground" data-testid="playlists-empty">
              {t("playlists.empty")}
            </p>
          )}
          {tagsUi.bar}
          {tagsUi.mode === "all" ? (
            <>
              {tagsUi.noMatch(tagsUi.shown(playlists).length)}
              {playlistTiles(tagsUi.shown(playlists))}
            </>
          ) : (
            tagsUi.byTag
          )}
        </section>
      );
    }
    if (route.kind === "playlist") {
      const playlist = playlists.find((row) => row.id === route.id);
      if (!playlist) {
        return (
          <section data-testid="playlist-page">
            <ParrotBackButton label={t("back")} onClick={back} />
            <p className="text-muted-foreground">{t("playlists.empty")}</p>
          </section>
        );
      }
      const liked = isLikedPlaylist(playlist.id);
      const smart = isSmartPlaylist(playlist) ? playlist : null;
      const sorted = smart && smartSort?.id === playlist.id ? smartSort.sorted : null;
      const playlistList = pageSongList("playlist", `playlist:${playlist.id}`);
      // A column order sorts the entries, so taking a song out still names its place in the playlist.
      const entries = smart ? [] : sortParrotPageItems(playlistEntries(playlist, tracks), playlistList.order, (entry) => entry.song);
      // PAR-PERF-01: the worker's list in the picked sort; while that one is on its way, the playlist's newest-first one.
      const smartKey = (query: ParrotSongsQuery) => smartLists.get(parrotSongsQueryKey(query));
      const songs = smart
        ? (smartKey({ kind: "smart", filters: smart.filters, ...(sorted ? { sorted } : {}) }) ?? smartKey({ kind: "smart", filters: smart.filters }) ?? [])
        : entries.map((entry) => entry.song);
      const setSorted = (next: ParrotSmartPlaylistSort | null) => setSmartSort(next ? { id: playlist.id, sorted: next } : null);
      return (
        <section data-testid="playlist-page">
          <ParrotBackButton label={t("back")} onClick={back} />
          <ParrotPageHeader
            cover={<ParrotPlaylistArt id={playlist.id} liked={liked} smart={Boolean(smart)} className="w-56 shadow-2xl shadow-black/50" />}
            kicker={t("playlists.kicker")}
            title={playlistName(playlist)}
            titleTestId="playlist-title"
            underTitle={tagsUi.pageChips(playlist)}
            detail={
              <>
                {smart && <ParrotSmartPlaylistBadge label={t("playlists.updatesItself")} className="mr-2" />}
                {liked ? `${t("playlists.likedBody")} · ${countText(language, t, "song", songs.length)}` : countText(language, t, "song", songs.length)}
                {keptLine("playlist", playlist.id)}
              </>
            }
            actions={
              <>
                <PlayAll t={t} disabled={songs.length === 0} onClick={() => play(songs, 0, false)} />
                {keepButton("playlist", playlist.id)}
                <Button variant="secondary" disabled={songs.length === 0} onClick={() => play(songs, Math.floor(Math.random() * songs.length), true)} data-testid="playlist-shuffle">
                  <Shuffle className="mr-2 h-4 w-4" aria-hidden />
                  {t("player.shuffle")}
                </Button>
                {playlistEditor.pageActions(playlist)}
                {smart && (
                  <ParrotSmartPlaylistControls
                    filters={smart.filters}
                    onFilters={(filters) => void playlistEditor.save([{ kind: "setFilters", id: playlist.id, filters }])}
                    sorted={sorted}
                    onSorted={setSorted}
                    genres={smartFilterOptions.genres}
                    decades={smartFilterOptions.decades}
                    rangeBounds={smartFilterOptions.rangeBounds}
                    songFields={songFields}
                    labels={toolbarLabels}
                  />
                )}
              </>
            }
          />
          {songs.length === 0 ? (
            <p className="text-muted-foreground" data-testid="playlist-empty">
              {smart ? t("playlists.smartEmpty") : t("playlists.emptyPlaylist")}
            </p>
          ) : (
            <ParrotSongList
              tracks={songs}
              playingId={playingTrack?.id}
              playing={playing}
              showAlbum
              labels={songLabels}
              columns={
                smart
                  ? {
                      // The playlists' chosen columns; the sort is the smart playlist's own (PAR-PL-07): its third
                      // click goes back to newest added.
                      ...playlistList.columns,
                      sorted: parrotSmartPlaylistSortArrow(sorted),
                      onSort: (field) => setSorted(nextParrotSmartPlaylistSort(sorted, field)),
                    }
                  : playlistList.columns
              }
              onPlay={(i) => play(songs, i)}
              onToggle={() => toggleRef.current?.()}
              actions={songEnd}
              menu={smart ? songMenu({ kind: "list" }) : songMenu({ kind: "playlist" }, (track, index) => playlistEditor.removeSong(playlist, track.id, entries[index]?.position ?? index))}
              testId="playlist-tracks"
              unavailable={songAway}
              links={nameLinks}
            />
          )}
        </section>
      );
    }
    return libraryPage();
  };

  const tabActive = (kind: "home" | "library" | "playlists") =>
    !(kind !== "home" && libraryClosed) &&
    (route.kind === kind || (kind === "library" && (route.kind === "album" || route.kind === "artist" || route.kind === "genre")) || (kind === "playlists" && route.kind === "playlist"));
  const tab = (kind: "home" | "library" | "playlists", label: string, Icon: typeof House, testId: string) => {
    const disabled = kind !== "home" && libraryClosed;
    const active = tabActive(kind);
    return (
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        aria-label={label}
        title={label}
        disabled={disabled}
        className={desktopTopNavItemClassName({ isActive: active, disabled })}
        onClick={() => go({ kind })}
        data-testid={testId}
      >
        <Icon className="size-4" aria-hidden />
        {/* Once the labels no longer fit, a tab shows only its icon (UX-TOP-04, PAR-LOOK-04). */}
        <DesktopTopNavLabel>{label}</DesktopTopNavLabel>
      </button>
    );
  };
  const iconAction = (label: string, Icon: typeof House, onClick: () => void, testId: string, extra?: { disabled?: boolean; active?: boolean }) => (
    <Button
      variant="ghost"
      size="icon"
      className={`${desktopTopNavIconActionClassName} ${extra?.active ? "bg-[#161b22] text-white" : ""}`}
      aria-label={label}
      title={label}
      disabled={extra?.disabled}
      onClick={onClick}
      data-testid={testId}
    >
      <Icon className="size-4" aria-hidden />
    </Button>
  );
  const profileMenu = profileStore
    ? {
        store: profileStore,
        log: parrotProfilesLog,
        signOutLabel: t("library.signOut"),
        onSignOut: () => void requestSignOut(),
        onAddProfile: () => openProfiles(true),
        onManageProfiles: () => openProfiles(false),
      }
    : null;
  const menuTab = (kind: "home" | "library" | "playlists", label: string, Icon: typeof House): DesktopTopNavMenuEntry => ({
    id: kind,
    label,
    icon: <Icon className="size-4" aria-hidden />,
    disabled: kind !== "home" && libraryClosed,
    active: tabActive(kind),
    onSelect: () => go({ kind }),
    testId: `top-nav-menu-${kind}`,
  });
  const menuAction = (id: string, label: string, Icon: typeof House, onSelect: () => void): DesktopTopNavMenuEntry => ({
    id,
    label,
    icon: <Icon className="size-4" aria-hidden />,
    active: id === "settings" && route.kind === "settings",
    onSelect,
    testId: `top-nav-menu-${id}`,
  });

  return (
    <div className="flex h-screen flex-col">
      <DesktopAppTopNav
        logoSrc="./icon.png"
        logoAlt=""
        title="Parrot"
        desktopLayout="balanced"
        // ACCT-UNPAID-05, UX-NOTICE-08: an unpaid account is said by a small sign inside the fixed bar, on every page.
        status={
          <UnpaidAccessSign
            language={language}
            onOpen={() => {
              settingsVisits.current += 1;
              go({ kind: "settings", section: "account", visit: settingsVisits.current });
            }}
          />
        }
        desktopNav={
          <nav className="flex items-center gap-1">
            {tab("home", t("nav.home"), House, "home-tab")}
            {tab("library", t("library.title"), LibraryBig, "library-tab")}
            {tab("playlists", t("nav.playlists"), ListMusic, "playlists-tab")}
          </nav>
        }
        leadingActions={
          <>
            {iconAction(searchPaletteStrings("parrot", language).title, Search, () => setSearchOpen(true), "parrot-top-nav-search")}
            <BadgerIconButton
              label={t("addMusic.label")}
              icon={badgerTopBarIcons.add}
              onClick={() => {
                setAddOpen(true);
              }}
              testId="library-import"
            />
            {/* UX-JOBS-01: imports and how they went live in the Jobs panel, as in Badger, not in a strip. */}
            <ImportJobs
              t={t}
              language={language}
              onReview={reviewImport}
              albumFor={(albumId) => {
                const album = coverFor(albumId);
                return album ? { title: album.title, cover: album.coverThumbUrl ?? album.coverUrl } : undefined;
              }}
              open={jobsOpen}
              onOpenChange={setJobsOpen}
            />
          </>
        }
        notificationAction={
          <NoticeBell history={noticeHistory} t={noticeT} language={language} onOpenTarget={openNoticeTarget} open={noticesOpen} onOpenChange={setNoticesOpen} />
        }
        accountAction={iconAction(t("nav.settings"), Settings, () => go({ kind: "settings" }), "nav-settings", { active: route.kind === "settings" })}
        signOutAction={profileMenu ? <ParrotProfileMenu {...profileMenu} language={language} /> : null}
        // UX-TOP-04: once not even the icons fit, the burger alone opens a sheet with everything the bar held.
        compactActions={
          <>
            <DesktopTopNavMenuButton ref={menuTriggerRef} label={t("nav.openMenu")} open={menuOpen} onOpen={() => setMenuOpen(true)} />
            <DesktopTopNavMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              triggerRef={menuTriggerRef}
              logoSrc="./icon.png"
              title="Parrot"
              navLabel={t("nav.appNav")}
              description={t("nav.openMenu")}
              nav={[menuTab("home", t("nav.home"), House), menuTab("library", t("library.title"), LibraryBig), menuTab("playlists", t("nav.playlists"), ListMusic)]}
              actions={[
                menuAction("search", searchPaletteStrings("parrot", language).title, Search, () => setSearchOpen(true)),
                menuAction("add", t("addMusic.label"), Plus, () => setAddOpen(true)),
                menuAction("jobs", t("jobs.title"), FlaskConical, () => setJobsOpen(true)),
                menuAction("notifications", t("nav.notifications"), Bell, () => setNoticesOpen(true)),
                menuAction("settings", t("nav.settings"), Settings, () => go({ kind: "settings" })),
              ]}
              profileMenu={profileMenu ? { ...profileMenu, t: parrotProfilesT(language) } : undefined}
              profilesLabel={(name) => parrotProfilesT(language)("profiles.menuA11y", { name })}
            />
          </>
        }
      />
      {/* PAR-LOOK-07: on now-playing the page fills main's height (a flex column), so only the tab content scrolls. */}
      <main className={cn("min-h-0 flex-1 overflow-y-auto px-10 py-8", route.kind === "nowPlaying" && "flex flex-col")}>
        <FounderBanner language={language} status={founder.status} onDismiss={founder.dismiss} className="mb-6" />
        {/* UX-CRASH-03: what the watchdog reads as the screen; `contents` keeps main's layout (now-playing's column). */}
        <div ref={screenRootRef} className="contents">
          {loadError && <p className="text-sm text-destructive">{t("library.loadError", { error: loadError })}</p>}
          {content === "loading" && !loadError && route.kind !== "settings" && <LibraryLoading label={t("library.loading")} />}
          {/* UX-CRASH-01: a crashing screen blanks only itself; the top bar and player keep working, leaving clears it;
              "Try again" reads the library afresh first. */}
          <RenderBoundary name={`route:${route.kind}`} resetKey={route} onRetry={() => load(true)}>
            {() => page()}
          </RenderBoundary>
        </div>
      </main>
      <AddMusic t={t} open={addOpen} onOpenChange={setAddOpen} onScanned={scanned} />
      <Notifications />
      {ownLyrics.dialogs}
      <WindowDropOverlay
        drop={drop}
        labels={{
          dropTitle: t("addMusic.dropTitle"),
          dropSubtitle: t("addMusic.dropSubtitle"),
          processingTitle: t("addMusic.dropReading"),
          processingSubtitle: t("addMusic.dropWait"),
        }}
      />
      <RenderBoundary name="player" className="m-2">
      <Player
        like={(track) => like(track)}
        t={t}
        userId={userId}
        profile={currentProfile}
        queue={queue}
        onQueue={setQueue}
        onPlaying={setPlaying}
        startAt={startAt}
        onPosition={(track, ms) => {
          saveHistory((current) => recordPosition(current, track, ms));
          saveQueue((current) => rememberPosition(current, track.id, ms, Date.now()));
        }}
        // The lyrics (and the lyrics editor's taps, PAR-LYR-10) follow the exact time; elsewhere whole seconds are enough
        // (Home's "Resume 1:18", PAR-HOME-01), and Home redraws once a second rather than at every tick.
        onClock={route.kind === "nowPlaying" || ownLyrics.editing ? clock.write : (ms) => clock.write(ms - (ms % 1000))}
        seekRef={seekRef}
        toggleRef={toggleRef}
        coverFor={coverFor}
        coverFetching={albumCoverFetching}
        openTab={route.kind === "nowPlaying" && route.tab !== "about" ? route.tab : null}
        onOpen={(tabName) => {
          if (tabName === null && route.kind === "nowPlaying") back();
          else if (route.kind === "nowPlaying") setRoute({ kind: "nowPlaying", tab: tabName ?? "queue" });
          else open({ kind: "nowPlaying", tab: tabName ?? "queue" });
        }}
        onOpenArtist={nameLinks.onOpenArtist}
        onOpenAlbum={nameLinks.onOpenAlbum}
      />
      </RenderBoundary>
      {/* UX-SETUP-10 / UX-UPDATE-01: "Your profile" alone for a profile picked after setup that still owes it, and
          "New in this update" over the library for a profile from before the update. */}
      {profileStore ? (
        <RenderBoundary name="profile-setup" variant="overlay">
          <ProfileSetupOverlays app={parrotStartApp} store={profileStore} language={language} t={t} />
        </RenderBoundary>
      ) : null}
      {/* PAR-TOUR-01/02: step 1 once per computer the first time Home shows after setup, steps 2 and 3 on the first
          import; Settings replays it (PAR-TOUR-04). The player needs no tip (PAR-TOUR-03). */}
      <DesktopTourHost
        app="parrot"
        language={language}
        ready={route.kind === "home" && library !== null}
        suppressed={window.parrot.firstTourOff}
        videoSrc={tourDropVideo}
        onPickFiles={() => pickAndScan("files")}
      />
      <DesktopStreamSlotPrompt bridge={window.parrot} language={language} closeLabel={t("close")} />
      {feedbackOpen && (
        <RenderBoundary name="feedback" variant="overlay">
          <DesktopFeedbackDialog language={language} send={(input) => window.parrot.sendFeedback(input)} onClose={() => setFeedbackOpen(false)} />
        </RenderBoundary>
      )}
      {planOpen && (
        <RenderBoundary name="plans" variant="overlay">
          <Plans t={t} language={language} profileStore={profileStore} onClose={() => setPlanOpen(false)} />
        </RenderBoundary>
      )}
      {pairOpen && <PairDevice language={language} onClose={() => setPairOpen(false)} />}
      {signOutKeyCheckDialog}
      <ParrotCentralSearchPalette
        open={searchOpen}
        onOpenChange={setSearchOpen}
        source={searchSource}
        page={searchPage}
        language={language}
        t={t}
        onOpenArtist={(id) => open({ kind: "artist", id })}
        onOpenAlbum={(id) => open({ kind: "album", id })}
        onOpenPlaylist={(id) => open({ kind: "playlist", id })}
        onOpenGenre={(id) => {
          const found = genreLibrary.genres.find((genre) => genre.id === id);
          if (found) openGenre(found.path);
        }}
        onOpenTag={tagsUi.openTag}
        onApplyFilter={applySearchFilter}
        addToQueue={{
          label: t("card.addToQueue"),
          onAdd: ({ id }) => {
            const song = tracksById.get(id);
            if (song) enqueue([song], "end");
          },
        }}
        renderCover={(albumId) => {
          const src = coverFor(albumId)?.coverUrl;
          return src ? <img src={src} alt="" className="size-full object-cover" /> : null;
        }}
      />
      {playlistEditor.dialogs}
      {tagsUi.dialogs}
      <ParrotConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={t("manage.deleteTitle", { title: removing?.title ?? "" })}
        body={removing ? deleteBody(removing) : ""}
        confirmLabel={t("manage.delete")}
        cancelLabel={t("manage.cancel")}
        onConfirm={() => void confirmDelete()}
        testId="manage-delete-confirm"
      />
      <ParrotKeepChoiceDialog
        open={choosing !== null}
        title={t("kept.chooseTitle")}
        body={t("kept.chooseBody")}
        choices={(choosing?.choices ?? []).map((choice) => ({
          key: choice.key,
          label: choice.label,
          detail: t("kept.choiceDetail", { songs: countText(language, t, "song", choice.songs), size: formatLocalizedStorage(choice.bytes, language) }),
        }))}
        cancelLabel={t("kept.cancel")}
        onCancel={() => setChoosing(null)}
        onPick={(key) => {
          if (!choosing) return;
          setChoosing(null);
          void window.parrot.keep(choosing.kind, choosing.id, key).then(setKept);
        }}
      />
      {editing ? (
        <ParrotEditMetadataDialog
          open
          onOpenChange={(next) => !next && !editBusy && setEditing(null)}
          kind={editing.target.kind}
          initial={editing.fields}
          current={editing.current}
          coverUrl={editing.coverUrl}
          labels={{
            title: t(`manage.editTitle.${editing.target.kind}`),
            cancel: t("manage.cancel"),
            submit: t("manage.save"),
            changed: t("manage.changed"),
            field: {
              title: t("manage.field.title"),
              artist: t("manage.field.artist"),
              album: t("manage.field.album"),
              albumArtist: t("manage.field.albumArtist"),
              number: t("manage.field.number"),
              disc: t("manage.field.disc"),
              year: t("manage.field.year"),
              genre: t("manage.field.genre"),
              cover: t("manage.field.cover"),
            },
            coverHint: t("manage.coverHint"),
            coverPick: t("manage.coverPick"),
            coverFrame: t("import.cover.frame"),
            coverTooLarge,
            frame: coverFrameLabels(t),
          }}
          error={editError}
          busy={editBusy}
          suggest={editSuggest}
          suggestLabels={editSuggestLabels(t)}
          lyrics={editLyrics}
          lyricsLabels={editLyricsLabels(t)}
          more={editMore}
          onSubmit={(fields, cover, more) => void saveEdit(fields, cover, more)}
        />
      ) : null}
      {editingArtist ? (
        <ParrotEditArtistDialog
          open
          onOpenChange={(next) => !next && !editBusy && setEditingArtist(null)}
          initialName={editingArtist.name}
          pictureUrl={editingArtist.pictureUrl}
          labels={{
            title: t("manage.editTitle.artist"),
            name: t("manage.field.name"),
            photo: t("manage.field.photo"),
            photoHint: t("manage.photoHint"),
            photoPick: t("manage.photoPick"),
            photoFrame: t("manage.photoFrame"),
            automatic: t("manage.photoAutomatic"),
            tooLarge: coverTooLarge,
            changed: t("manage.changed"),
            cancel: t("manage.cancel"),
            submit: t("manage.save"),
            frame: { ...coverFrameLabels(t), title: t("manage.photoFrameTitle"), hint: t("manage.photoFrameHint") },
          }}
          error={editError}
          busy={editBusy}
          onSubmit={(name, picture) => void saveArtist(name, picture)}
        />
      ) : null}
      {importScan && importStatus?.phase === "review" ? (
        <ImportQuotaCheck language={language} scan={importScan} onCancel={() => void window.parrot.cancelImport().then(() => setImportScan(null))}>
          {({ leftOut, answered }) => (
            <ImportReview
              t={t}
              language={language}
              scan={importScan}
              tracks={tracks}
              suggest={editSuggest}
              leftOut={leftOut}
              storageAnswered={answered}
              onStarted={(name) => setImportStarted({ name })}
              onDone={() => setImportScan(null)}
            />
          )}
        </ImportQuotaCheck>
      ) : null}
      {importStarted ? <AutoPlanOffer language={language} uploading={importStarted.name} onClose={() => setImportStarted(null)} /> : null}
      <span className="hidden" data-testid="signed-in-user">
        {state.user?.email}
      </span>
    </div>
  );
}

function PlayAll({ t, disabled, onClick }: { t: Translate; disabled: boolean; onClick: () => void }) {
  return (
    <Button onClick={onClick} disabled={disabled} data-testid="library-play-all">
      <Play className="mr-2 h-4 w-4 fill-current" aria-hidden />
      {t("player.play")}
    </Button>
  );
}

function DeleteButton({ t, onClick }: { t: Translate; onClick: () => void }) {
  return (
    <Button variant="outline" onClick={onClick} data-testid="library-delete">
      <Trash2 className="mr-2 h-4 w-4" aria-hidden />
      {t("manage.delete")}
    </Button>
  );
}
