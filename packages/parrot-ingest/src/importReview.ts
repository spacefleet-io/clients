// The import review's state and rules (PAR-UP-05, PAR-UP-08, PAR-UP-10, PAR-QUOTA-01), apart from how it is drawn: the
// desktop's dialog and the phone's screens show the same albums, the same checks and send the same names. What only an
// app can do (ask our music library, read a file's pictures, start the uploads) it gives as `calls`.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  cleanParrotTitles,
  isParrotCopyId,
  matchParrotImportTracks,
  parrotAlbumArtists,
  parrotAlbumKey,
  parrotImportFromMatch,
  type ParrotImportPlacedFile,
  type ParrotImportUnidentifiedFile,
  type ParrotTitleCleanupRule,
} from "@space/parrot-core";
import type { CoverCrop } from "@space/shared/coverPicture";
import type { ParrotPhotoCredit } from "@space/parrot-library-db-definition";
import type { AccountStorageSummary, MusicAlbum } from "@space/shared/api";
import { autoScaleTakesImport, type AutoScaleApi, type AutoScaleState } from "@space/shared/billingCheckout";
import { evaluateImportQuota } from "@space/shared/importQuota";
import type { BillingPeriod } from "@space/shared/storagePlans";
import { parrotFileAlbums, parrotImportSlots, parrotLightCopyBytes, parrotTrackKey, type ParrotFileAlbum } from "./importAlbums";
import type { ParrotImportEdit, ParrotScanEntry } from "./importEdit";
import { useParrotImportLyrics, type ParrotImportLyrics, type ParrotLyricsLibrarySong } from "./importReviewLyrics";
import { parrotFileName, type ParrotImportScan } from "./scanSongs";

/** The songs the user ticked in the confirm dialog, with the names they confirmed (PAR-UP-05); their lyrics come with {@link ParrotImportLyricsChoice}. */
export type ParrotImportSelection = Array<Omit<ParrotImportEdit, "lyrics"> & { file: string }>;
/**
 * PAR-LYR-09: a lyrics file of the waiting scan the user left placed on a song in the review: one of the import's (its
 * audio file) or of the library (its id). A same-name `.lrc` not among them was removed from its song.
 */
export type ParrotImportLyricsChoice = { lyricsFile: string; song: { file: string } | { trackId: string } };
/** PAR-UP-05: an album of our music library with its 500 px cover as a data: URL (null when it has none). */
export type ParrotImportFoundAlbum = { album: MusicAlbum; cover: string | null };
/** An album the lookup placed files on, with its full tracklist and those files (`sure` false: "Check"). */
export type ParrotImportMatchedAlbum = ParrotImportFoundAlbum & { tracklistKnown: boolean; files: ParrotImportPlacedFile[] };
/**
 * PAR-UP-08: one album of the waiting scan looked up on its own. `albums` are the albums its files really match;
 * `unidentified` the files matching nothing (`lookup-failed` when the lookup could not be asked), imported as is.
 * `stopped`: "Import as is" stopped the lookup (or the scan was answered), the album is imported from its tags.
 */
export type ParrotImportAlbumMatch =
  | { kind: "found"; albums: ParrotImportMatchedAlbum[]; unidentified: ParrotImportUnidentifiedFile[] }
  | { kind: "stopped" };
/** PAR-UP-08 "Wrong album? Search": the albums our music library found for what the user typed. */
export type ParrotImportAlbumSearch = { kind: "found"; results: ParrotImportFoundAlbum[] } | { kind: "failed" };
/**
 * PAR-UP-08: a picture the review can make an album's cover (built into the album's files, or an image file the user
 * picked): `id` names it in the confirm, `data` is what the review shows (a JPEG or PNG at most 500 px wide), `width`
 * and `height` the picture's own size, `files` how many of the album's files carry it.
 */
export type ParrotImportPicture = { id: string; data: string; width: number; height: number; files: number };
/** PAR-UP-06: a matched artist's photo as a data: URL (null when no source has one) and its credit (Commons photos only). */
export type ParrotImportArtistPhoto = { photo: string | null; credit: ParrotPhotoCredit | null };

/**
 * The figures an import is checked against (PAR-QUOTA-01), read after the scan and again at the confirm: the account's
 * storage, the bytes this device still has to upload from earlier imports (the server does not count them yet), and
 * the period the account pays by, for the plans offered (monthly when it has none, or it cannot be read), and the
 * automatic plan's setting (null when off, or it cannot be read).
 */
export type ParrotImportQuotaFigures = {
  storage: AccountStorageSummary;
  pendingLocalBytes: number;
  billingPeriod: BillingPeriod;
  autoScale: AutoScaleState | null;
};

/** What the review asks of the app. The same object for as long as the review is open: its lookups start again with a new one. */
export type ParrotImportReviewCalls = {
  /** One file album looked up on its own (PAR-UP-08); `id` is its key, which {@link stopImportAlbumMatch} names. */
  matchImportAlbum(query: { id: string; files: string[] }): Promise<ParrotImportAlbumMatch>;
  stopImportAlbumMatch(id: string): Promise<unknown>;
  /** The cover of an album of our music library, as a data: URL. */
  importCover(albumId: string): Promise<string | null>;
  /** The pictures built into these files. */
  importAlbumPictures(files: string[]): Promise<ParrotImportPicture[]>;
  importArtistPhoto(artistId: string): Promise<ParrotImportArtistPhoto>;
  importQuotaFigures(): Promise<{ ok: true; value: ParrotImportQuotaFigures } | { ok: false; code: string }>;
  makeAutoScaleRoom: AutoScaleApi["makeAutoScaleRoom"];
  /** Starts the uploads. */
  confirmImport(selection: ParrotImportSelection, lyrics: ParrotImportLyricsChoice[]): Promise<unknown>;
  /** Drops the scan: nothing is uploaded. */
  cancelImport(): Promise<unknown>;
};

/** An album of the import in the quota window, with what it adds to the account. */
export type ParrotImportQuotaItem = { id: string; label: string; bytes: number };

/** An album of our music library songs are placed on, with whether its tracklist is whole (false: the album lookup failed). */
type PlacedAlbum = ParrotImportFoundAlbum & { tracklistKnown: boolean };
/** Where a matched song goes: a track of an album (`number` null: added by the user, not on the tracklist). */
type Place = { albumKey: string; disc: number; number: number | null; sure: boolean };
/** Where a file album's lookup is: stopped by its "Import as is", answered, or unable to ask. */
type Lookup = "searching" | "stopped" | "done" | "failed";
/** The album names the user typed for a card (a typed name, even emptied, wins). */
type AlbumTyped = { album?: string; artist?: string; year?: string };
/** The cover the user chose for a card (null: the card's own) and the square they framed on it (null: the centre). */
type CoverChoice = { picture: ParrotImportPicture | null; crop: CoverCrop | null };
/**
 * One album card of the review: a file album named by its tags (looking up, imported as is, or not found), or an
 * album of our music library the lookup placed songs on. `rank` keeps a card where its file album was in the list.
 */
export type ParrotImportCard = ParrotFileCard | ParrotLibraryCard;
type ParrotFileCard = { kind: "file"; key: string; rank: number; source: ParrotFileAlbum; files: ParrotScanEntry[]; state: "searching" | "asis" | "notfound" | "failed" };
export type ParrotLibraryCard = { kind: "library"; key: string; rank: number; found: PlacedAlbum; files: ParrotScanEntry[]; state: "matched" };

/** What a card shows as its cover: its source, the picture of the files it is (null: the library's), and the square framed on it. */
export type ParrotImportCover = { src: string | null; picture: ParrotImportPicture | null; crop: CoverCrop | null };
/** One of this import's own albums with free tracks, offered as a one-tap target (PAR-UP-10). */
export type ParrotImportHereAlbum = { key: string; found: PlacedAlbum; cover: ParrotImportCover; have: number; total: number };
/**
 * PAR-UP-10: a song that is on two albums, as its line says it. `kept`: on its folder's album, `album` being the other
 * one, where it would be song `n` of `total` (0: its tracklist is unknown). `moved`: on the other one, `album` being
 * the one it came from. `taken`: another song already sits on the track it would go to.
 */
export type ParrotImportAlsoOn = { state: "moved"; album: string; taken: boolean } | { state: "kept"; album: string; taken: boolean; n: number; total: number };

/** The metadata's id of "Various Artists", the album artist of a compilation whose songs each keep their own artist. */
const VARIOUS_ARTISTS_ID = "89ad4ac3-39f7-470e-963a-56509c546377";
/** How many albums are looked up at once (the service spaces its own calls; each album asks a few). */
const IMPORT_LOOKUP_LANES = 3;
/** How many covers the review asks at once: the service spaces its own calls to each cover source (META-PUB-02). */
const IMPORT_COVER_LANES = 3;

/** A typed year: four digits, else none. */
const yearOf = (text: string): number | null => (/^\d{4}$/.test(text.trim()) ? Number(text.trim()) : null);
/** The album's artists' names, as its row and header say them ("Linnet Park & Jun-O"). */
const artistNames = (found: ParrotImportFoundAlbum) => parrotAlbumArtists(found.album).map((artist) => artist.name).join(" & ");
const isVariousArtists = (found: ParrotImportFoundAlbum) =>
  found.album.artist.id === VARIOUS_ARTISTS_ID || found.album.artist.name.trim().toLowerCase() === "various artists";

/**
 * Asks the covers of `ids` in their order, `IMPORT_COVER_LANES` at a time, and hands each to `onCover` as it comes;
 * stops asking once `live()` turns false. A failed cover answers null (the disc stays).
 */
const askCovers = async (importCover: ParrotImportReviewCalls["importCover"], ids: readonly string[], live: () => boolean, onCover: (id: string, cover: string | null) => void) => {
  let next = 0;
  const lane = async () => {
    while (next < ids.length && live()) {
      const id = ids[next++];
      const cover = await importCover(id).catch((error: unknown) => {
        console.warn(`[import-review] cover ${id} failed`, error);
        return null;
      });
      console.info(`[import-review] cover ${id}: ${cover ? "found" : "none"}`);
      if (live()) onCover(id, cover);
    }
  };
  await Promise.all(Array.from({ length: Math.min(IMPORT_COVER_LANES, ids.length) }, lane));
};

/**
 * The covers of a search's albums (PAR-UP-05): the search answers without them, then the albums' covers are asked a
 * few at a time (`askCovers`) and each is drawn as it comes; the disc shows meanwhile. Answers `found` with its cover
 * filled.
 */
function useSearchCovers(importCover: ParrotImportReviewCalls["importCover"], answer: ParrotImportAlbumSearch | null) {
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  const ids = answer?.kind === "found" ? [...new Set(answer.results.flatMap((found) => found.album.id ?? []))].join(",") : "";
  useEffect(() => {
    if (!ids) return;
    let stale = false;
    void askCovers(importCover, ids.split(","), () => !stale, (id, cover) => setCovers((previous) => ({ ...previous, [id]: cover })));
    return () => {
      stale = true;
    };
  }, [ids, importCover]);
  return <Found extends ParrotImportFoundAlbum>(found: Found): Found => {
    const id = found.album.id;
    return found.cover || !id || !covers[id] ? found : { ...found, cover: covers[id] };
  };
}

/** The review of one scan as `useParrotImportReview` gives it: what an app draws, and what it calls when the user acts. */
export type ParrotImportReview = {
  cards: ParrotImportCard[];
  current: ParrotImportCard;
  /** How many albums are still being looked up. */
  looking: number;
  /** The albums that wait for "Looks right". */
  pending: ParrotImportCard[];
  importing: ParrotScanEntry[];
  importingBytes: number;
  keptLyrics: ParrotImportLyricsChoice[];
  lyrics: ParrotImportLyrics;
  goesIn: string[];
  /** The found albums' artists, by their id. */
  photos: Record<string, ParrotImportArtistPhoto>;
  busy: boolean;
  canConfirm: boolean;
  quotaCheckFailed: boolean;
  /** The import could not start: nothing was sent, and the confirm can be asked again. */
  confirmFailed: boolean;
  quotaAsk: (ParrotImportQuotaFigures & { items: ParrotImportQuotaItem[] }) | null;
  isTicked: (file: string) => boolean;
  /** False: the lookup was unsure this song is that track. */
  isSure: (file: string) => boolean;
  isCheck: (card: ParrotImportCard) => boolean;
  onTracksOf: (card: ParrotImportCard) => number;
  /** The songs on a found album's tracklist, each track with its song (null: not in this import), then the songs on none of its tracks. */
  trackRows: (card: ParrotLibraryCard) => { tracks: { track: MusicAlbum["tracks"][number]; entry: ParrotScanEntry | null }[]; added: ParrotScanEntry[] };
  hereFor: (card: ParrotImportCard) => ParrotImportHereAlbum[];
  alsoOnOf: (file: string) => ParrotImportAlsoOn | null;
  cleanupsOf: (card: ParrotImportCard) => { rule: ParrotTitleCleanupRule; text: string; count: number; undone: boolean }[];
  slotOf: (file: string) => { disc: number; number: number } | null;
  songTitle: (card: ParrotImportCard, entry: ParrotScanEntry) => string;
  cardTitle: (card: ParrotImportCard) => string;
  cardArtist: (card: ParrotImportCard) => string;
  cardYear: (card: ParrotImportCard) => string;
  coverOf: (card: ParrotImportCard) => ParrotImportCover;
  /** The card's pictures, the commonest first; undefined while they are still being read. */
  picturesOf: (card: ParrotImportCard) => readonly ParrotImportPicture[] | undefined;
  select: (card: ParrotImportCard) => void;
  setTicked: (files: string[], on: boolean) => void;
  stopLookup: (card: ParrotImportCard) => void;
  typeSong: (file: string, value: string) => void;
  typeAlbum: (card: ParrotImportCard, field: keyof AlbumTyped, value: string) => void;
  pickArtist: (card: ParrotImportCard, artist: string, album: string | null) => void;
  toggleCleanup: (card: ParrotImportCard, rule: ParrotTitleCleanupRule) => void;
  /** Null: the album's own cover. */
  chooseCover: (card: ParrotImportCard, picture: ParrotImportPicture | null) => void;
  addPicture: (card: ParrotImportCard, picture: ParrotImportPicture) => void;
  frameCover: (card: ParrotImportCard, crop: CoverCrop | null) => void;
  moveSong: (card: ParrotImportCard, file: string, to: number) => void;
  moveAlsoOn: (file: string, to: "there" | "home") => void;
  chooseAlbum: (card: ParrotImportCard, found: ParrotImportFoundAlbum) => void;
  clearMatch: (card: ParrotImportCard) => void;
  confirmMatch: (card: ParrotImportCard) => void;
  /** Selects the next album that waits for "Looks right". */
  walkChecks: () => void;
  /** The space question's answer: the whole import, only the albums picked in it, or null (nothing is sent). */
  answerQuota: (only: ReadonlySet<string> | "all" | null) => void;
  cancel: () => Promise<void>;
  confirm: () => Promise<void>;
};

/**
 * The review of one scan: its albums, what each lookup found, what the user changed, and the confirm with its space
 * check. A file album is named by its tags at once and looked up on its own, so a lookup never blocks another album.
 */
export function useParrotImportReview({
  scan,
  tracks,
  calls,
  leftOut,
  storageAnswered = false,
  onDone,
  onStarted,
}: {
  scan: ParrotImportScan;
  /** The library's songs, which the import's lyrics files can go on too (PAR-LYR-09). */
  tracks: readonly ParrotLyricsLibrarySong[];
  calls: ParrotImportReviewCalls;
  /** PAR-QUOTA-01: the songs of the albums the user left out before the review: they start unticked. */
  leftOut?: ReadonlySet<string>;
  /** PAR-QUOTA-01: the user was already told the account is nearly full, and went on. */
  storageAnswered?: boolean;
  onDone: () => void;
  /** Songs are going up; the album's name when they are all from one. */
  onStarted?: (name: string | null) => void;
}): ParrotImportReview {
  const fileAlbums = useMemo(() => parrotFileAlbums(scan.entries), [scan]);
  /** PAR-META-23: the clean-ups each file album proposes for its names, by its key, and the ones the user undid. */
  const [undone, setUndone] = useState<Record<string, ReadonlySet<ParrotTitleCleanupRule>>>({});
  const cleanups = useMemo(() => {
    const tagged = new Map(scan.entries.map((entry) => [entry.file, entry]));
    return new Map(
      fileAlbums.map((album) => {
        const input = { artist: album.artist, album: album.title, titles: album.files.map((file) => tagged.get(file)?.title ?? "") };
        return [album.key, { proposed: cleanParrotTitles(input).applied, now: cleanParrotTitles(input, undone[album.key]) }] as const;
      }),
    );
  }, [scan, fileAlbums, undone]);
  /** The scan's songs as the review shows them: their tags, with their album's clean-ups applied. */
  const entries = useMemo(() => {
    const shown = new Map(scan.entries.map((entry) => [entry.file, entry]));
    for (const album of fileAlbums) {
      const now = cleanups.get(album.key)?.now;
      if (!now) continue;
      album.files.forEach((file, index) => {
        const entry = shown.get(file);
        if (entry) shown.set(file, { ...entry, title: now.titles[index] ?? entry.title, album: now.album === album.title ? entry.album : now.album });
      });
    }
    return shown;
  }, [scan, fileAlbums, cleanups]);
  const lyrics = useParrotImportLyrics(scan, entries, tracks);
  const rankOf = useMemo(() => new Map(fileAlbums.flatMap((album, rank) => album.files.map((file) => [file, rank] as const))), [fileAlbums]);

  const [lookups, setLookups] = useState<Record<string, Lookup>>(() => Object.fromEntries(fileAlbums.map((album) => [album.key, "searching" as const])));
  const stopped = useRef(new Set<string>());
  const [albums, setAlbums] = useState<Record<string, PlacedAlbum>>({});
  const [places, setPlaces] = useState<Record<string, Place>>({});
  /**
   * PAR-UP-10 (Chris 2026-11-27, "(A) looks best"): songs kept with their folder's album that are also on another
   * album of the artist: where they sit by default (`home`) and the track "Move there" puts them on (`there`).
   */
  const [alsoOn, setAlsoOn] = useState<Record<string, { home: Place; there: Place }>>({});
  /** Songs the lookup could place nowhere: imported as is, marked to be identified later. */
  const [lost, setLost] = useState<ReadonlySet<string>>(new Set());
  /** Albums whose "Check" the user answered with "Looks right". */
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => leftOut ?? new Set());
  /** Only the song names the user typed: a typed name (even emptied) wins over the match and the tags. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [albumTyped, setAlbumTyped] = useState<Record<string, AlbumTyped>>({});
  /** A file album's songs in the order the user dragged them to. */
  const [order, setOrder] = useState<Record<string, string[]>>({});
  const [covers, setCovers] = useState<Record<string, CoverChoice>>({});
  const [picturesOf, setPicturesOf] = useState<Record<string, ParrotImportPicture[]>>({});
  const askedPictures = useRef(new Set<string>());
  /** The card whose details show, named by one of its songs (a card follows its songs when it turns into another). */
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmFailed, setConfirmFailed] = useState(false);
  /** PAR-QUOTA-01: the account's storage could not be read at the last click: nothing went in; the button retries. */
  const [quotaCheckFailed, setQuotaCheckFailed] = useState(false);
  /** PAR-QUOTA-01: the import does not fit, or fills the account: the quota window asks what to do. */
  const [quotaAsk, setQuotaAsk] = useState<(ParrotImportQuotaFigures & { items: ParrotImportQuotaItem[] }) | null>(null);
  /** The matched artists' photos (PAR-UP-06), by their id in the metadata; an artist not in it yet is still being asked. */
  const [photos, setPhotos] = useState<Record<string, ParrotImportArtistPhoto>>({});
  const askedPhotos = useRef(new Set<string>());

  // Each album looks itself up on its own, IMPORT_LOOKUP_LANES at a time, in the list's order.
  useEffect(() => {
    console.info(`[import-review] showing ${scan.entries.length} song(s) on ${fileAlbums.length} album(s), ${scan.unreadable.length} unreadable; looking each album up`);
    let live = true;
    const show = (album: ParrotFileAlbum, answer: ParrotImportAlbumMatch) => {
      if (answer.kind === "stopped") {
        setLookups((previous) => ({ ...previous, [album.key]: "stopped" }));
        return;
      }
      const failed = answer.albums.length === 0 && answer.unidentified.length > 0 && answer.unidentified.every((file) => file.reason === "lookup-failed");
      console.info(`[import-review] album ${JSON.stringify(album.title)}: ${answer.albums.length} album(s) found, ${answer.unidentified.length} song(s) as is${failed ? " (lookup failed)" : ""}`);
      const elsewhere = answer.albums.flatMap((found) =>
        found.files.flatMap((file) => {
          if (!file.alsoOn) return [];
          const there = { album: file.alsoOn.album, cover: null, tracklistKnown: file.alsoOn.tracklistKnown };
          const home: Place = { albumKey: parrotAlbumKey(found.album), disc: file.disc, number: file.number, sure: file.sure };
          // With no tracklist the other album's card cannot show the track: the song goes there with no number.
          const thereTrack = file.alsoOn.tracklistKnown ? file.alsoOn.number : null;
          return [{ file: file.file, found: there, home, there: { albumKey: parrotAlbumKey(file.alsoOn.album), disc: file.alsoOn.disc, number: thereTrack, sure: file.alsoOn.sure } }];
        }),
      );
      setAlbums((previous) => {
        const next = { ...previous };
        for (const { files: _files, ...found } of answer.albums) next[parrotAlbumKey(found.album)] ??= found;
        for (const { found } of elsewhere) next[parrotAlbumKey(found.album)] ??= found;
        return next;
      });
      if (elsewhere.length > 0) {
        console.info(`[import-review] album ${JSON.stringify(album.title)}: ${elsewhere.length} song(s) kept here, also on another album`);
        setAlsoOn((previous) => ({ ...previous, ...Object.fromEntries(elsewhere.map(({ file, home, there }) => [file, { home, there }])) }));
      }
      setPlaces((previous) => ({
        ...previous,
        ...Object.fromEntries(answer.albums.flatMap((found) => found.files.map((file) => [file.file, { albumKey: parrotAlbumKey(found.album), disc: file.disc, number: file.number, sure: file.sure }]))),
      }));
      if (answer.unidentified.length > 0) setLost((previous) => new Set([...previous, ...answer.unidentified.map((file) => file.file)]));
      setLookups((previous) => ({ ...previous, [album.key]: failed ? "failed" : "done" }));
      // The covers come after the albums (#2509): a few at a time, each drawn as it comes; the disc shows meanwhile.
      const ids = [...new Set([...answer.albums, ...elsewhere.map(({ found }) => found)].flatMap((found) => (!found.cover && found.album.id ? [found.album.id] : [])))];
      void askCovers(calls.importCover, ids, () => live, (id, cover) => {
        if (!cover) return;
        setAlbums((previous) => Object.fromEntries(Object.entries(previous).map(([key, found]) => [key, found.album.id === id && !found.cover ? { ...found, cover } : found])));
      });
    };
    let next = 0;
    const lane = async () => {
      while (live && next < fileAlbums.length) {
        const album = fileAlbums[next++];
        if (stopped.current.has(album.key)) continue;
        const answer = await calls.matchImportAlbum({ id: album.key, files: album.files }).catch((error: unknown): ParrotImportAlbumMatch => {
          console.warn(`[import-review] album ${JSON.stringify(album.title)} lookup failed`, error);
          return { kind: "found", albums: [], unidentified: album.files.map((file) => ({ file, reason: "lookup-failed" as const })) };
        });
        if (live && !stopped.current.has(album.key)) show(album, answer);
      }
    };
    void Promise.all(Array.from({ length: Math.min(IMPORT_LOOKUP_LANES, fileAlbums.length) }, lane));
    return () => {
      live = false;
    };
  }, [scan, fileAlbums, calls]);

  /** The album cards: file albums keep their place in the list, a found album takes its songs' place. */
  const cards = useMemo<ParrotImportCard[]>(() => {
    const out: ParrotImportCard[] = [];
    fileAlbums.forEach((source, rank) => {
      const key = `file:${source.key}`;
      const dragged = (order[key] ?? []).filter((file) => source.files.includes(file));
      const files = [...dragged, ...source.files.filter((file) => !dragged.includes(file))]
        .filter((file) => !places[file])
        .flatMap((file) => entries.get(file) ?? []);
      if (files.length === 0) return;
      const lookup = lookups[source.key] ?? "searching";
      const state = lookup === "searching" ? "searching" : lookup === "stopped" ? "asis" : lookup === "failed" ? "failed" : "notfound";
      out.push({ kind: "file", key, rank, source: { ...source, title: cleanups.get(source.key)?.now.album ?? source.title }, files, state });
    });
    const byAlbum = new Map<string, ParrotScanEntry[]>();
    for (const [file, place] of Object.entries(places)) {
      const entry = entries.get(file);
      if (entry && albums[place.albumKey]) byAlbum.set(place.albumKey, [...(byAlbum.get(place.albumKey) ?? []), entry]);
    }
    const onAlbum = (entry: ParrotScanEntry) => {
      const place = places[entry.file];
      return place.number === null ? Number.MAX_SAFE_INTEGER : place.disc * 10_000 + place.number;
    };
    for (const [albumKey, files] of byAlbum) {
      files.sort((a, b) => onAlbum(a) - onAlbum(b) || a.title.localeCompare(b.title));
      out.push({ kind: "library", key: `lib:${albumKey}`, rank: Math.min(...files.map((entry) => rankOf.get(entry.file) ?? 0)), found: albums[albumKey], files, state: "matched" });
    }
    return out.sort((a, b) => a.rank - b.rank || (a.kind === b.kind ? 0 : a.kind === "library" ? -1 : 1));
  }, [fileAlbums, cleanups, order, places, entries, lookups, albums, rankOf]);

  const cardOf = useMemo(() => new Map(cards.flatMap((card) => card.files.map((entry) => [entry.file, card] as const))), [cards]);
  /**
   * Each file album song's number. Numbers made up for songs whose tags have none (1..n, `parrotImportSlots`) count
   * only once the user has ordered that album; until then a song keeps its tags' number, or none, so an untouched
   * song takes no slot of an album the library already has (PAR-LIB-05).
   */
  const slotOf = useMemo(
    () =>
      new Map(
        cards.flatMap((card) => {
          if (card.kind !== "file") return [];
          const slots = parrotImportSlots(card.files);
          const ordered = order[card.key] !== undefined;
          return card.files.map((entry, index) => [entry.file, ordered ? slots[index] : { disc: entry.disc > 0 ? entry.disc : 1, number: entry.number }] as const);
        }),
      ),
    [cards, order],
  );
  const current = (selectedFile ? cardOf.get(selectedFile) : undefined) ?? cards[0] ?? null;
  const looking = cards.filter((card) => card.state === "searching").length;
  /** A found album some of whose songs the lookup was unsure of, which the user has not answered yet ("Check"). */
  const isCheck = (card: ParrotImportCard) => card.kind === "library" && card.files.some((entry) => !places[entry.file]?.sure) && !confirmed.has(parrotAlbumKey(card.found.album));
  /** How many of a found album's tracks the review's songs sit on. */
  const onTracksOf = (card: ParrotImportCard) => (card.kind === "library" ? card.files.filter((entry) => places[entry.file]?.number != null).length : 0);
  /** The checks Import waits on (PAR-UP-10): each Check card with a ticked song, in the list's order. */
  const pending = cards.filter((card) => isCheck(card) && card.files.some((entry) => !unticked.has(entry.file)));
  /** The pending check after `card` in the list, else the first other one, else none. */
  const checkAfter = (card: ParrotImportCard | null) => {
    const at = card ? pending.findIndex((one) => one.key === card.key) : -1;
    const rest = pending.filter((one) => one.key !== card?.key);
    return rest[Math.max(at, 0)] ?? rest[0] ?? null;
  };

  // Each card's pictures (the covers built into its files) are asked once, one card at a time.
  const cardKeys = cards.map((card) => card.key).join("|");
  const cardsNow = useRef(cards);
  cardsNow.current = cards;
  useEffect(() => {
    const missing = cardsNow.current.filter((card) => !askedPictures.current.has(card.key));
    if (missing.length === 0) return;
    for (const card of missing) askedPictures.current.add(card.key);
    void (async () => {
      for (const card of missing) {
        const pictures = await calls.importAlbumPictures(card.files.map((entry) => entry.file)).catch((error: unknown) => {
          console.warn(`[import-review] pictures of ${JSON.stringify(card.key)} failed`, error);
          return [] as ParrotImportPicture[];
        });
        setPicturesOf((previous) => ({ ...previous, [card.key]: [...pictures].sort((a, b) => b.files - a.files) }));
      }
    })();
  }, [cardKeys, calls]);

  /** Every matched album's artists (PAR-UP-06), each once: their photos are asked for the album headers. */
  const artistIds = [
    ...new Set(cards.flatMap((card) => (card.kind === "library" ? parrotAlbumArtists(card.found.album).flatMap((artist) => (artist.id ? [artist.id] : [])) : []))),
  ].join(",");
  // Each artist's photo is asked once, one at a time (polite to the lookup); the drawn picture shows meanwhile.
  useEffect(() => {
    const missing = artistIds ? artistIds.split(",").filter((artistId) => !askedPhotos.current.has(artistId)) : [];
    if (missing.length === 0) return;
    for (const artistId of missing) askedPhotos.current.add(artistId);
    void (async () => {
      for (const artistId of missing) {
        const answer = await calls.importArtistPhoto(artistId).catch((error: unknown) => {
          console.warn(`[import-review] artist photo ${artistId} failed`, error);
          return { photo: null, credit: null };
        });
        console.info(`[import-review] artist photo ${artistId}: ${answer.photo ? "found" : "none"}`);
        setPhotos((previous) => ({ ...previous, [artistId]: answer }));
      }
    })();
  }, [artistIds, calls]);

  /** The cover a card shows and imports: the user's choice, else the library's cover, else its files' commonest picture. */
  const coverOf = (card: ParrotImportCard): ParrotImportCover => {
    const choice = covers[card.key];
    const crop = choice?.crop ?? null;
    if (choice?.picture) return { src: choice.picture.data, picture: choice.picture, crop };
    if (card.kind === "library" && card.found.cover) return { src: card.found.cover, picture: null, crop };
    const picture = picturesOf[card.key]?.[0] ?? null;
    return { src: picture?.data ?? null, picture, crop };
  };
  /** The confirm's cover fields: a chosen or framed picture by its id, a framed library cover by its crop. */
  const coverEdit = (card: ParrotImportCard): Pick<ParrotImportEdit, "coverPicture" | "coverCrop"> => {
    const { picture, crop } = coverOf(card);
    if (covers[card.key]?.picture && picture) return { coverPicture: picture.id, ...(crop ? { coverCrop: crop } : {}) };
    if (!crop) return {};
    return picture ? { coverPicture: picture.id, coverCrop: crop } : { coverCrop: crop };
  };

  /**
   * What the import stores for a song. A file album's song: its tags, the names typed on its card, the number its
   * place in the card gives it (PAR-UP-08). A matched song: the typed names, else the matched track's, else the tags;
   * it takes the release's album artist (a "Various Artists" tag stands only when the match is itself a various-artists
   * compilation, whose songs keep their own artist) and the cover the review shows (PAR-META-04).
   */
  const named = (entry: ParrotScanEntry, card: ParrotImportCard): ParrotImportEdit => {
    const own = typed[entry.file];
    const at = albumTyped[card.key] ?? {};
    const year = at.year === undefined ? undefined : yearOf(at.year);
    if (card.kind === "file") {
      const slot = slotOf.get(entry.file) ?? { disc: entry.disc, number: entry.number };
      const byCardArtist = !entry.artist || entry.artist === card.source.artist;
      return {
        title: own ?? entry.title,
        artist: at.artist !== undefined && byCardArtist ? at.artist : entry.artist,
        album: at.album ?? entry.album,
        ...(at.artist !== undefined ? { albumArtist: at.artist } : {}),
        ...(year !== undefined ? { year } : {}),
        ...(slot.number > 0 ? { number: slot.number, disc: slot.disc } : {}),
        ...coverEdit(card),
        // Only a song the lookup could not place is marked to be identified later; "Import as is" is the user's choice.
        ...(lost.has(entry.file) ? { unidentified: true } : {}),
      };
    }
    const { album, tracklistKnown, cover } = card.found;
    const place = places[entry.file];
    const track = place?.number == null ? null : (album.tracks.find((candidate) => candidate.disc === place.disc && candidate.number === place.number) ?? null);
    const fill = track ? parrotImportFromMatch(album, track) : null;
    const variousArtists = isVariousArtists(card.found);
    return {
      title: own ?? fill?.title ?? entry.title,
      artist: variousArtists ? entry.artist : (at.artist ?? album.artist.name),
      album: at.album ?? album.title,
      albumArtist: at.artist ?? album.artist.name,
      albumArtistMusicId: at.artist === undefined ? album.artist.id : null,
      year: year !== undefined ? year : album.year,
      ...(fill ? { number: fill.number, disc: fill.disc } : {}),
      // The album's full tracklist (PAR-LIB-05), only when the album lookup gave it whole.
      ...(tracklistKnown ? { tracklist: album.tracks.map(({ disc, number, title, durationMs }) => ({ disc, number, title, durationMs })) } : {}),
      // The album's id in the metadata (PAR-COPY-01), so later refreshes and the cover pass find it.
      ...(album.id ? { albumMusicId: album.id } : {}),
      // The album's top genres from the catalog's votes (PAR-GENRE-01): they fill the album only when its files carry no genre.
      ...(album.genres?.length ? { albumGenres: album.genres } : {}),
      // The matched song's id in our music copy (PAR-LYR-01), so its lyrics lookup reads our copy by it; never an outside source's id (PAR-META-26).
      ...(track?.id && isParrotCopyId(track.id) ? { trackMusicId: track.id } : {}),
      ...(cover && album.id ? { coverId: album.id } : {}),
      ...coverEdit(card),
    };
  };

  /** The ticked songs as the review shows them (PAR-META-23: their album's clean-ups applied). */
  const importing = scan.entries.flatMap((entry) => (unticked.has(entry.file) ? [] : [entries.get(entry.file) ?? entry]));
  /** The lyrics files that go on a song: an import song's only while it is ticked (PAR-LYR-09). */
  const keptLyrics = lyrics.choices(new Set(importing.map((entry) => entry.file)));
  const importingBytes = importing.reduce((sum, entry) => sum + entry.size, 0);

  const setTicked = (files: string[], on: boolean) =>
    setUnticked((previous) => {
      const next = new Set(previous);
      for (const file of files) {
        if (on) next.delete(file);
        else next.add(file);
      }
      return next;
    });
  const select = (card: ParrotImportCard) => setSelectedFile(card.files[0]?.file ?? null);
  const stopLookup = (card: ParrotImportCard) => {
    if (card.kind !== "file") return;
    console.info(`[import-review] album ${JSON.stringify(card.source.title)}: import as is, lookup stopped by the user`);
    stopped.current.add(card.source.key);
    setLookups((previous) => ({ ...previous, [card.source.key]: "stopped" }));
    void calls.stopImportAlbumMatch(card.source.key).catch((error: unknown) => console.warn("[import-review] stop failed", error));
  };
  const typeAlbum = (card: ParrotImportCard, field: keyof AlbumTyped, value: string) => setAlbumTyped((previous) => ({ ...previous, [card.key]: { ...previous[card.key], [field]: value } }));
  const takenOn = (albumKey: string, except: string[] = []) =>
    Object.entries(places)
      .filter(([file, placed]) => placed.albumKey === albumKey && placed.number !== null && !except.includes(file))
      .map(([, placed]) => ({ disc: placed.disc, number: placed.number as number }));
  /** "In the End (2001)": an album as the "Also on" line names it. */
  const albumLabel = (album: PlacedAlbum["album"]) => (album.year ? `${album.title} (${album.year})` : album.title);
  /** PAR-UP-10 "Move there" / "Move back": one song changes album; the rest of its folder stays where it is. */
  const moveAlsoOn = (file: string, to: "there" | "home") => {
    const flag = alsoOn[file];
    if (!flag) return;
    console.info(`[import-review] ${JSON.stringify(parrotFileName(file))} moved ${to === "there" ? "to" : "back to"} ${JSON.stringify(to === "there" ? flag.there.albumKey : flag.home.albumKey)}`);
    setPlaces((previous) => ({ ...previous, [file]: flag[to] }));
    setLost((previous) => new Set([...previous].filter((one) => one !== file)));
  };
  /** A flagged song has its "Also on" line while it sits on either album the flag names (not after Not this album or Wrong album). */
  const alsoOnShows = (file: string) => {
    const flag = alsoOn[file];
    const place = places[file];
    return !!flag && !!place && !!albums[flag.home.albumKey] && !!albums[flag.there.albumKey] && (place.albumKey === flag.home.albumKey || place.albumKey === flag.there.albumKey);
  };
  /** The "Also on" line under a flagged song: kept on its album, or moved to the other one; null when it has none. */
  const alsoOnOf = (file: string): ParrotImportAlsoOn | null => {
    if (!alsoOnShows(file)) return null;
    const flag = alsoOn[file];
    /** Another song of the review already holds the track this song would go to (no number holds none). */
    const taken = (target: Place) => target.number !== null && takenOn(target.albumKey, [file]).some((track) => track.disc === target.disc && track.number === target.number);
    if (places[file].albumKey === flag.there.albumKey) return { state: "moved", album: albumLabel(albums[flag.home.albumKey].album), taken: taken(flag.home) };
    const there = albums[flag.there.albumKey];
    return {
      state: "kept",
      album: albumLabel(there.album),
      taken: taken(flag.there),
      n: Object.values(places).filter((placed) => placed.albumKey === flag.there.albumKey).length + 1,
      total: there.tracklistKnown ? there.album.tracks.length : 0,
    };
  };
  /**
   * "Wrong album? Search", or one of this import's own albums (PAR-UP-10): the card's songs move onto the picked
   * album, each on the track its title, number or a near-same title with a fitting length gives it, or with no number
   * when none fits. Picking an album the review already shows merges the two: its songs and these make one card.
   */
  const chooseAlbum = (card: ParrotImportCard, found: ParrotImportFoundAlbum) => {
    const target: PlacedAlbum = { ...found, tracklistKnown: true };
    const albumKey = parrotAlbumKey(target.album);
    const songs = card.files.map((entry) => ({ file: entry.file, title: named(entry, card).title, disc: entry.disc, number: entry.number, durationMs: entry.durationMs }));
    const paired = matchParrotImportTracks(songs, target.album, takenOn(albumKey, card.files.map((entry) => entry.file)));
    const onTracks = [...paired].flatMap(([file, track]) => (track ? [{ file, disc: track.disc, number: track.number }] : []));
    const loose = [...paired].flatMap(([file, track]) => (track ? [] : [file]));
    const merged = albums[albumKey] !== undefined && Object.values(places).some((place) => place.albumKey === albumKey);
    console.info(
      `[import-review] ${JSON.stringify(card.key)} moved to ${JSON.stringify(albumKey)}${merged ? " (already in this import: merged)" : ""}: ${onTracks.length} song(s) on its tracks, ${loose.length} with no track`,
    );
    setTyped((previous) => Object.fromEntries(Object.entries(previous).filter(([file]) => !onTracks.some((placed) => placed.file === file))));
    setAlbums((previous) => ({ ...previous, [albumKey]: previous[albumKey] ?? target }));
    setPlaces((previous) => {
      const next = { ...previous };
      for (const { file, disc, number } of onTracks) next[file] = { albumKey, disc, number, sure: true };
      for (const file of loose) next[file] = { albumKey, disc: 1, number: null, sure: true };
      return next;
    });
    setLost((previous) => new Set([...previous].filter((file) => !paired.has(file))));
    setConfirmed((previous) => new Set(previous).add(albumKey));
    setSelectedFile(card.files[0]?.file ?? null);
  };
  /** "Not this album": the songs go back to their file albums, as is, to be identified later. */
  const clearMatch = (card: ParrotImportCard) => {
    const files = card.files.map((entry) => entry.file);
    const next = checkAfter(card);
    console.info(`[import-review] match ${JSON.stringify(card.key)} cleared: ${files.length} song(s) back as is; next check ${next ? JSON.stringify(next.key) : "none"}`);
    setPlaces((previous) => Object.fromEntries(Object.entries(previous).filter(([file]) => !files.includes(file))));
    setLost((previous) => new Set([...previous, ...files]));
    if (next) select(next);
  };
  /** "Looks right": the user vouches for the album; the next check shows. */
  const confirmMatch = (card: ParrotImportCard) => {
    if (card.kind !== "library") return;
    const next = checkAfter(card);
    console.info(`[import-review] match ${JSON.stringify(card.key)} confirmed by the user; next check ${next ? JSON.stringify(next.key) : "none"}`);
    setConfirmed((previous) => new Set(previous).add(parrotAlbumKey(card.found.album)));
    if (next) select(next);
  };
  /** "Check N albums": shows the next album waiting on the user's answer. */
  const walkChecks = () => {
    const next = current && pending.some((one) => one.key === current.key) ? (checkAfter(current) ?? current) : pending[0];
    if (!next) return;
    console.info(`[import-review] walk: ${pending.length} check(s) left, showing ${JSON.stringify(next.key)}`);
    select(next);
  };
  /** Moves a file album's song to `to` (an index between its songs); the numbers follow the order. */
  const moveSong = (card: ParrotImportCard, file: string, to: number) => {
    const list = card.files.map((entry) => entry.file);
    const from = list.indexOf(file);
    if (from < 0) return;
    list.splice(from, 1);
    list.splice(Math.max(0, Math.min(list.length, to > from ? to - 1 : to)), 0, file);
    setOrder((previous) => ({ ...previous, [card.key]: list }));
  };

  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    console.info("[import-review] cancel: nothing is uploaded");
    await calls.cancelImport();
    onDone();
  };
  /** Sends the import: every ticked song, or only those of the albums in `only` (PAR-QUOTA-01 "import only these"). */
  const submit = async (only?: ReadonlySet<string>) => {
    setBusy(true);
    setConfirmFailed(false);
    const kept = only ? importing.filter((entry) => only.has(cardOf.get(entry.file)?.key ?? "")) : importing;
    const selection = kept.flatMap((entry) => {
      const card = cardOf.get(entry.file);
      return card ? [{ file: entry.file, ...named(entry, card) }] : [];
    });
    const lyricsKept = only ? lyrics.choices(new Set(kept.map((entry) => entry.file))) : keptLyrics;
    const asIs = selection.filter((item) => item.unidentified).length;
    const framed = Object.values(covers).filter((choice) => choice.crop).length;
    console.info(
      `[import-review] confirm: ${selection.length} of ${scan.entries.length} song(s) on ${cards.length} album(s), ${asIs} to identify later, ${Object.keys(typed).length + Object.keys(albumTyped).length} edited, ${framed} cover(s) framed`,
    );
    console.info(`[import-review] confirm: ${lyricsKept.length} of ${scan.lyrics.length} lyrics file(s) go on a song`);
    try {
      await calls.confirmImport(selection, lyricsKept);
    } catch (error) {
      console.error(`[import-review] confirm failed: ${error instanceof Error ? error.message : String(error)}`);
      setConfirmFailed(true);
      setBusy(false);
      return;
    }
    if (selection.length > 0) {
      const albums = new Set(kept.map((entry) => cardOf.get(entry.file)));
      const [album] = albums;
      onStarted?.(albums.size === 1 && album ? cardTitle(album) : null);
    }
    onDone();
  };
  /**
   * PAR-QUOTA-01: before anything is uploaded, the import is checked against the account's space, read fresh at this
   * click together with what this device still has to upload from earlier imports. It goes ahead only when it fits;
   * otherwise the quota window asks; storage that cannot be read blocks it, and the button stays there for a retry.
   */
  const confirm = async () => {
    if (busy || looking > 0 || pending.length > 0) return;
    // Lyrics only: nothing new takes space worth checking.
    if (importing.length === 0) return submit();
    setBusy(true);
    setQuotaCheckFailed(false);
    setConfirmFailed(false);
    console.info(`[import-quota] check-started: ${importing.length} song(s)`);
    const figures = await calls.importQuotaFigures().catch((error: unknown) => {
      console.info(`[import-quota] check-failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (!figures?.ok) {
      if (figures) console.info(`[import-quota] check-failed: ${figures.code}`);
      setQuotaCheckFailed(true);
      setBusy(false);
      return;
    }
    const { storage, pendingLocalBytes, billingPeriod, autoScale } = figures.value;
    // Each song adds its file and its light copy (PAR-FMT-02: every song gets one), counted per album.
    const bytesOf = new Map<string, number>();
    for (const entry of importing) {
      const key = cardOf.get(entry.file)?.key;
      if (key) bytesOf.set(key, (bytesOf.get(key) ?? 0) + entry.size + parrotLightCopyBytes(entry.durationMs));
    }
    const items = cards.flatMap((card) => {
      const bytes = bytesOf.get(card.key);
      return bytes === undefined ? [] : [{ id: card.key, label: `${cardTitle(card)} – ${cardArtist(card)}`, bytes }];
    });
    const verdict = evaluateImportQuota({ items, storage, pendingLocalBytes, billingPeriod });
    console.info(
      `[import-quota] checked: verdict=${verdict.verdict} neededBytes=${verdict.neededBytes} spaceLeftBytes=${verdict.spaceLeftBytes} pendingLocalBytes=${pendingLocalBytes} plan=${storage.plan} limitBytes=${storage.limitBytes ?? "unlimited"}`,
    );
    // "Your account is nearly full" was answered before the review: not asked twice for the same import.
    if (verdict.verdict === "fits" || (verdict.verdict === "high-usage" && storageAnswered)) return submit();
    const autoScaled = await autoScaleTakesImport({
      autoScale,
      verdict: verdict.verdict,
      bytes: verdict.neededBytes + pendingLocalBytes,
      makeRoom: calls.makeAutoScaleRoom,
    });
    if (autoScaled) return submit();
    setQuotaAsk({ ...figures.value, items });
    setBusy(false);
  };

  const cardTitle = (card: ParrotImportCard) => albumTyped[card.key]?.album ?? (card.kind === "file" ? card.source.title : card.found.album.title);
  const cardArtist = (card: ParrotImportCard) => albumTyped[card.key]?.artist ?? (card.kind === "file" ? card.source.artist : artistNames(card.found));
  const cardYear = (card: ParrotImportCard) => albumTyped[card.key]?.year ?? String((card.kind === "file" ? card.source.year : card.found.album.year) ?? "");
  /** PAR-UP-10: with songs also on other albums, the footer names the albums the import makes, as the songs sit now. */
  const goesIn =
    !Object.keys(alsoOn).some(alsoOnShows)
      ? []
      : cards
          .filter((card) => card.files.some((entry) => !unticked.has(entry.file)))
          .map((card) => (cardYear(card) ? `${cardTitle(card)} (${cardYear(card)})` : cardTitle(card)));

  /** The songs on a found album's tracklist, each track with its song (null: not in this import), then the songs on none of its tracks. */
  const trackRows = (card: ParrotLibraryCard) => {
    const byTrack = new Map<string, ParrotScanEntry>();
    const added: ParrotScanEntry[] = [];
    for (const entry of card.files) {
      const place = places[entry.file];
      if (place?.number == null) added.push(entry);
      else byTrack.set(parrotTrackKey({ disc: place.disc, number: place.number }), entry);
    }
    return { tracks: card.found.album.tracks.map((track) => ({ track, entry: byTrack.get(parrotTrackKey(track)) ?? null })), added };
  };
  /** PAR-UP-10: this import's other albums with free tracks, one tap away from `card`. */
  const hereFor = (card: ParrotImportCard): ParrotImportHereAlbum[] =>
    cards.flatMap((other) =>
      other.kind === "library" && other.key !== card.key && other.found.tracklistKnown && onTracksOf(other) < other.found.album.tracks.length
        ? [{ key: other.key, found: other.found, cover: coverOf(other), have: onTracksOf(other), total: other.found.album.tracks.length }]
        : [],
    );
  /** PAR-META-23: what the review took off a file album's names, each with whether the user undid it. */
  const cleanupsOf = (card: ParrotImportCard) =>
    card.kind === "file" ? (cleanups.get(card.source.key)?.proposed ?? []).map((applied) => ({ ...applied, undone: undone[card.source.key]?.has(applied.rule) ?? false })) : [];
  const toggleCleanup = (card: ParrotImportCard, rule: ParrotTitleCleanupRule) => {
    if (card.kind !== "file") return;
    const next = new Set(undone[card.source.key]);
    if (!next.delete(rule)) next.add(rule);
    console.info(`[import-review] album ${JSON.stringify(card.source.title)}: clean-up ${rule} ${next.has(rule) ? "undone" : "redone"}`);
    setUndone((previous) => ({ ...previous, [card.source.key]: next }));
  };
  const typeSong = (file: string, value: string) => setTyped((previous) => ({ ...previous, [file]: value }));
  /** An artist picked from the suggestions; a suggestion naming an album fills both names. */
  const pickArtist = (card: ParrotImportCard, artist: string, album: string | null) => {
    console.info(`[import-review] ${JSON.stringify(card.key)} artist picked from the suggestions`);
    setAlbumTyped((previous) => ({ ...previous, [card.key]: { ...previous[card.key], artist, ...(album ? { album } : {}) } }));
  };
  const chooseCover = (card: ParrotImportCard, picture: ParrotImportPicture | null) => {
    console.info(`[import-review] ${JSON.stringify(card.key)} cover: ${picture ? `${picture.id} (${picture.width} × ${picture.height})` : "its own"}`);
    setCovers((previous) => ({ ...previous, [card.key]: { picture, crop: null } }));
  };
  /** A picture the user picked themselves: it joins the card's pictures and becomes its cover. */
  const addPicture = (card: ParrotImportCard, picture: ParrotImportPicture) => {
    setPicturesOf((previous) => ({ ...previous, [card.key]: [picture, ...(previous[card.key] ?? []).filter((other) => other.id !== picture.id)] }));
    chooseCover(card, picture);
  };
  /** PAR-META-22 "Frame the cover": the square kept of the card's cover (null: its centre). */
  const frameCover = (card: ParrotImportCard, crop: CoverCrop | null) => {
    console.info(`[import-review] ${JSON.stringify(card.key)} cover framed: ${crop ? `${crop.left.toFixed(3)},${crop.top.toFixed(3)} × ${crop.size.toFixed(3)}` : "centre"}`);
    setCovers((previous) => ({ ...previous, [card.key]: { picture: previous[card.key]?.picture ?? null, crop } }));
  };
  /** The quota window's answer: null closes it with nothing sent, else the whole import or only the albums picked in it. */
  const answerQuota = (only: ReadonlySet<string> | "all" | null) => {
    setQuotaAsk(null);
    if (only !== null) void submit(only === "all" ? undefined : only);
  };

  return {
    cards,
    current,
    looking,
    pending,
    importing,
    importingBytes,
    keptLyrics,
    lyrics,
    goesIn,
    photos,
    busy,
    canConfirm: !busy && (importing.length > 0 || keptLyrics.length > 0) && looking === 0 && pending.length === 0,
    quotaCheckFailed,
    confirmFailed,
    quotaAsk,
    isTicked: (file: string) => !unticked.has(file),
    /** False: the lookup was unsure this song is that track. */
    isSure: (file: string) => places[file]?.sure ?? true,
    isCheck,
    onTracksOf,
    trackRows,
    hereFor,
    alsoOnOf,
    cleanupsOf,
    slotOf: (file: string) => slotOf.get(file) ?? null,
    songTitle: (card: ParrotImportCard, entry: ParrotScanEntry) => named(entry, card).title,
    cardTitle,
    cardArtist,
    cardYear,
    coverOf,
    /** The card's pictures, the commonest first; undefined while they are still being read. */
    picturesOf: (card: ParrotImportCard): readonly ParrotImportPicture[] | undefined => picturesOf[card.key],
    select,
    setTicked,
    stopLookup,
    typeSong,
    typeAlbum,
    pickArtist,
    toggleCleanup,
    chooseCover,
    addPicture,
    frameCover,
    moveSong,
    moveAlsoOn,
    chooseAlbum,
    clearMatch,
    confirmMatch,
    walkChecks,
    answerQuota,
    cancel,
    confirm,
  };
}

/**
 * "Wrong album? Search" (PAR-UP-05): the user types an artist and an album, our music library answers a few albums with
 * their covers. The names start as the card shows them. `calls` is the same object at every render.
 */
export function useParrotAlbumSearch(
  calls: Pick<ParrotImportReviewCalls, "importCover"> & { searchImportAlbums(query: { artist: string; album: string }): Promise<ParrotImportAlbumSearch> },
  start: { artist: string; album: string },
) {
  const [artist, setArtist] = useState(start.artist);
  const [album, setAlbum] = useState(start.album);
  const [searching, setSearching] = useState(false);
  const [answer, setAnswer] = useState<ParrotImportAlbumSearch | null>(null);
  const withCover = useSearchCovers(calls.importCover, answer);
  const search = async () => {
    if (searching || (!artist.trim() && !album.trim())) return;
    setSearching(true);
    const found = await calls.searchImportAlbums({ artist, album }).catch((error: unknown) => {
      console.warn("[import-review] album search failed", error);
      return { kind: "failed" } as const;
    });
    console.info(`[import-review] album search: ${found.kind === "found" ? `${found.results.length} result(s)` : "failed"}`);
    setAnswer(found);
    setSearching(false);
  };
  return {
    artist,
    setArtist,
    album,
    setAlbum,
    searching,
    /** Null before the first search. */
    answer: answer?.kind === "found" ? { kind: "found" as const, results: answer.results.map(withCover) } : answer,
    search,
    clear: () => setAnswer(null),
  };
}
