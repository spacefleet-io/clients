/**
 * Parrot's library pieces shared by the browser-engine apps (desktop renderer and web player), drawn from the approved
 * design (PAR-LOOK-01): the Albums / Artists / Songs chips, the album and artist tiles and the grid that holds them, the
 * back button, the album and artist page header and the song list. Texts come in already translated, so each app keeps
 * its own string table.
 */
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Loader2, Play, Settings } from "lucide-react";
import {
  formatDuration,
  formatParrotBpm,
  parrotDayText,
  parrotSongColumns,
  parrotSongFieldDef,
  parrotSongFieldName,
  type ParrotAlbumRow,
  type ParrotSongColumn,
  type ParrotSongFieldDef,
  type ParrotSongFieldId,
  type ParrotSongFieldStored,
  type ParrotSongOrder,
} from "@space/parrot-core";
import { Checkbox } from "../checkbox";
import { LibraryModal, LibraryModalButtons } from "../library-row";
import { BackButton } from "../button";
import { GuardedItems, RenderBoundary } from "../render-boundary";
import { UNAVAILABLE_CLASS } from "../unavailable";
import { cn } from "../utils";
import { ParrotCardOverlay, type ParrotCardControls } from "./card-actions";
import { ParrotCover, ParrotEqualizer, ParrotNameLink } from "./components";
import { ParrotMenu, type ParrotMenuHandle, type ParrotMenuItem } from "./menu";
import { useWindowedRows } from "./windowed-rows";

/** The tile grid: about 10.5rem per tile, so a 1440px window shows 7 albums a row, as in the design. */
export function ParrotTileGrid({ kind = "album", children, testId }: { kind?: "album" | "artist"; children: ReactNode; testId?: string }) {
  return (
    <ul className={cn("grid gap-6", kind === "album" ? "grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]")} data-testid={testId}>
      {/* UX-CRASH-01: a tile that throws shows a placeholder in its cell; the other tiles stay. */}
      <GuardedItems name={testId ?? `${kind}-grid`} className="aspect-square">
        {children}
      </GuardedItems>
    </ul>
  );
}

/** The tiles' least width in rem (as `ParrotTileGrid`'s auto-fill) and the 1.5rem gap between them. */
const TILE_MIN_REM = { album: 10.5, artist: 9.5 } as const;
const TILE_GAP_REM = 1.5;

/**
 * How many tiles a row of `width` px holds, as CSS grid's `repeat(auto-fill, minmax(<min>rem, 1fr))` with a 1.5rem gap
 * counts them. No width yet (first draw, no layout): a 1440 px window's seven.
 */
export function parrotTileColumns(width: number, kind: "album" | "artist", remPx: number) {
  if (!(width > 0)) return 7;
  return Math.max(1, Math.floor((width + TILE_GAP_REM * remPx) / ((TILE_MIN_REM[kind] + TILE_GAP_REM) * remPx)));
}

/**
 * The tile grid for a list of any length (PAR-PERF-01, #5510): the same tiles and columns as `ParrotTileGrid`, but
 * only the rows of tiles on screen and two around them exist in the page; spacers stand in for the others, so the
 * scrollbar keeps the whole grid's length. Mounting all of a 100,000-song library's ~5,000 album tiles at once froze
 * the window for a quarter of a second at each switch of tab. `items` is the whole sorted, filtered list, so sorting
 * and filtering always cover every album; `tile` draws one (with its key) and gets its place in `items`.
 */
export function ParrotWindowedTileGrid<T>({ kind = "album", items, tile, testId }: { kind?: "album" | "artist"; items: readonly T[]; tile: (item: T, index: number) => ReactNode; testId?: string }) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [columns, setColumns] = useState(7);
  const rowCount = Math.ceil(items.length / columns);
  // A row of tiles is about 240 px at 1440 px; two rows beyond each edge keep a keyboard's next tile in the page.
  const { start, end, before, after, ref: rowsRef } = useWindowedRows(rowCount, { tag: "parrot-tile-grid", guessedRowPx: 240, overscanRows: 2, unmeasuredRows: 6 });
  const ref = useCallback(
    (element: HTMLElement | null) => {
      setBox(element);
      rowsRef(element);
    },
    [rowsRef]
  );
  useLayoutEffect(() => {
    if (!box) return;
    const measure = () => {
      const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const next = parrotTileColumns(box.getBoundingClientRect().width, kind, remPx);
      setColumns((was) => {
        if (was !== next) console.info("[parrot-tile-grid] columns", { grid: testId ?? kind, was, now: next, tiles: items.length });
        return next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(measure);
    resized.observe(box);
    return () => resized.disconnect();
  }, [box, kind, testId, items.length]);

  const rows: ReactNode[] = [];
  for (let r = start; r < end; r++) {
    const first = r * columns;
    rows.push(
      <ul key={r} data-row-index={r} className="grid gap-6 pb-6" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {/* UX-CRASH-01: a tile that throws shows a placeholder in its cell; the other tiles stay. */}
        <GuardedItems name={testId ?? `${kind}-grid`} className="aspect-square">
          {items.slice(first, first + columns).map((item, k) => tile(item, first + k))}
        </GuardedItems>
      </ul>
    );
  }
  return (
    <div ref={ref} style={{ overflowAnchor: "none" }} data-testid={testId} data-columns={columns} data-tiles={items.length} data-rows-drawn={end - start}>
      <div style={{ height: before }} aria-hidden data-testid={testId && `${testId}-before`} />
      {rows}
      <div style={{ height: after }} aria-hidden data-testid={testId && `${testId}-after`} />
    </div>
  );
}

/**
 * The album page's "Also by <artist>" row under the songs: the artist's other albums as tiles a little smaller than the
 * library's (8 a row at 1440px, as in the design). Nothing at all when the artist has no other album.
 */
export function ParrotAlsoBy<A extends { id: string }>({ title, albums, tile, testId = "album-also-by" }: { title: string; albums: readonly A[]; tile: (album: A) => ReactNode; testId?: string }) {
  if (albums.length === 0) return null;
  return (
    <section className="mt-8" data-testid={testId}>
      <h2 className="mb-3 text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">{title}</h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-5">{albums.map(tile)}</ul>
    </section>
  );
}

type ParrotAlbumTileProps = {
  album: { id: string; title: string; artistName: string; year?: number | null };
  /** The album's own picture (PAR-META-04); without one, or when it fails to load, the drawn picture shows. */
  src?: string | null;
  /** Shown when the album has no artist name. */
  unknownArtist: string;
  /** Green ring, equaliser badge and green title: this album is the one playing. */
  playing?: boolean;
  /** The badge's bars move only while the music really plays. */
  animated?: boolean;
  onOpen: () => void;
  /** Opens the album artist's page from the artist's name under the title (PAR-NAV-05); plain text without it. */
  onOpenArtist?: () => void;
  /** Play in the middle of the cover on hover or focus, and the "..." menu (PAR-CARD-01). */
  controls?: ParrotCardControls;
  /** Offline and not kept here: greyed out, does not open, no card controls (PAR-OFFL-04). */
  unavailable?: boolean;
  /**
   * PAR-UP-07: the label of an import still adding songs to this album ("Importing…"). The tile shows greyed with
   * the label over its cover, like a film still uploading in Badger; its songs already in the library still play.
   */
  importing?: string | null;
  /** PAR-UP-07: the album's cover is still being fetched: a shimmer instead of the drawn picture. */
  fetching?: boolean;
  testId?: string;
};

/** One album in the grid: its art, its title, then artist · year; the artist's name opens the artist (PAR-NAV-05). */
export function ParrotAlbumTile({ album, src, unknownArtist, playing = false, animated = false, onOpen, onOpenArtist, controls, unavailable = false, importing = null, fetching = false, testId = "album-tile" }: ParrotAlbumTileProps) {
  const artistLine = (
    <>
      {album.artistName || unknownArtist}
      {album.year ? ` · ${album.year}` : ""}
    </>
  );
  // The artist's name is its own button beside the tile's, never inside it (a button may not hold another).
  const artistLinked = Boolean(onOpenArtist && album.artistName && !unavailable);
  return (
    <li className="group relative">
      <button
        type="button"
        className={cn("w-full text-left", unavailable && UNAVAILABLE_CLASS)}
        onClick={onOpen}
        disabled={unavailable}
        data-testid={testId}
        data-playing={playing}
        data-unavailable={unavailable || undefined}
        data-importing={importing ? true : undefined}
      >
        <span className="relative block">
          <ParrotCover
            seed={album.id}
            src={src}
            label={album.title}
            playing={playing}
            animated={animated}
            fetching={fetching}
            className={cn("w-full transition-transform duration-200 group-hover:-translate-y-0.5", importing && "opacity-60 grayscale")}
          />
          {importing && (
            <span className="pointer-events-none absolute inset-x-[8%] bottom-[8%] flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold text-white" data-testid={`${testId}-importing`}>
              <Loader2 className="h-3 w-3 shrink-0 motion-safe:animate-spin" aria-hidden />
              <span className="truncate">{importing}</span>
            </span>
          )}
        </span>
        <p className={cn("mt-2.5 truncate text-sm font-semibold", playing && "text-primary", importing && "text-muted-foreground")}>{album.title}</p>
        {!artistLinked && <p className="truncate text-xs text-muted-foreground">{artistLine}</p>}
      </button>
      {artistLinked && (
        <p className="truncate text-xs text-muted-foreground">
          <ParrotNameLink onOpen={onOpenArtist} testId={`${testId}-artist`}>
            {album.artistName}
          </ParrotNameLink>
          {album.year ? ` · ${album.year}` : ""}
        </p>
      )}
      {controls && !unavailable && <ParrotCardOverlay controls={controls} testId={testId} />}
    </li>
  );
}

/** One artist in the grid: a round picture (the artist's photo when it has one), the name, then a detail line (albums · songs). */
export function ParrotArtistTile({
  id,
  src,
  name,
  detail,
  onOpen,
  controls,
  unavailable = false,
  fetching = false,
  testId = "artist-tile",
}: {
  id: string;
  /** The artist's photo (PAR-META-15); the drawn picture while it has none. */
  src?: string | null;
  name: string;
  detail: string;
  onOpen: () => void;
  controls?: ParrotCardControls;
  unavailable?: boolean;
  /** PAR-UP-07: the artist's photo is still being fetched: a shimmer instead of the drawn picture. */
  fetching?: boolean;
  testId?: string;
}) {
  return (
    <li className="group relative">
      <button type="button" className={cn("w-full text-center", unavailable && UNAVAILABLE_CLASS)} onClick={onOpen} disabled={unavailable} data-testid={testId} data-unavailable={unavailable || undefined}>
        <ParrotCover seed={id} src={src} fetching={fetching} className="w-full transition-transform duration-200 group-hover:-translate-y-0.5" rounded="rounded-full" />
        <p className="mt-2.5 truncate text-sm font-semibold">{name}</p>
        <p className="truncate text-xs text-muted-foreground">{detail}</p>
      </button>
      {controls && !unavailable && <ParrotCardOverlay controls={controls} rounded="rounded-full" testId={testId} />}
    </li>
  );
}

export type ParrotChip<T extends string> = { value: T; label: string; testId?: string };

/** The round chips that switch the library between its lists; the picked one is green. */
export function ParrotChips<T extends string>({ chips, value, onChange, className }: { chips: ParrotChip<T>[]; value: T; onChange: (value: T) => void; className?: string }) {
  return (
    <nav className={cn("flex gap-2", className)}>
      {chips.map((chip) => (
        <button
          key={chip.value}
          type="button"
          aria-pressed={value === chip.value}
          onClick={() => onChange(chip.value)}
          data-testid={chip.testId}
          className={cn(
            "h-8 rounded-full border px-4 text-xs font-semibold transition-colors",
            value === chip.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
          )}
        >
          {chip.label}
        </button>
      ))}
    </nav>
  );
}

/** Back to the list the page was opened from. */
export function ParrotBackButton({ label, onClick, testId = "library-back" }: { label: string; onClick: () => void; testId?: string }) {
  return <BackButton label={label} onClick={onClick} className="mb-4" testId={testId} />;
}

type ParrotPageHeaderProps = {
  /** The album's cover, or the artist's round picture. */
  cover: ReactNode;
  /** The small green word over the title ("Album", "Artist"). */
  kicker: string;
  title: ReactNode;
  titleTestId?: string;
  /** Right under the title, before the detail line: a playlist's tag chips (PAR-PL-06). */
  underTitle?: ReactNode;
  /** The line under the title: artist · year · songs, or albums · songs. */
  detail: ReactNode;
  /** The play buttons. */
  actions: ReactNode;
};

/** The head of an album or artist page: big art on the left, kicker, title, detail line and play buttons. */
export function ParrotPageHeader({ cover, kicker, title, titleTestId, underTitle, detail, actions }: ParrotPageHeaderProps) {
  return (
    <div className="mb-8 flex flex-wrap items-end gap-8">
      {cover}
      <div className="min-w-0 space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.12em] text-primary">{kicker}</p>
        <h1 className="font-['Space_Grotesk'] text-4xl font-bold tracking-tight md:text-5xl" data-testid={titleTestId}>
          {title}
        </h1>
        {underTitle}
        <p className="text-sm text-muted-foreground">{detail}</p>
        {actions}
      </div>
    </div>
  );
}

/** The big cover of an album page; `fetching`: its picture is still on its way (a shimmer, PAR-META-20). */
export function ParrotAlbumPageCover({ id, src, title, playing, animated, fetching }: { id: string; src?: string | null; title?: string; playing: boolean; animated: boolean; fetching?: boolean }) {
  return <ParrotCover seed={id} src={src} fetching={fetching} label={title} playing={playing} animated={animated} className="w-56 shadow-2xl shadow-black/50" />;
}

/** Who took an artist's photo and under which licence (a Commons photo, PAR-META-15). */
export type ParrotPhotoCredit = { author: string; licence: string; licenceUrl: string | null };

const LICENCE_SLOT = "\u0000";

/**
 * A photo's credit line ("Photo: author, licence", the licence linking to its text, PAR-META-15). `creditLabel` is the
 * translated line; the licence's place in it is found by asking for it with a marker, so every language may put it
 * where it likes.
 */
export function ParrotPhotoCreditLine({
  credit,
  creditLabel = (author, licence) => `Photo: ${author}, ${licence}`,
  className,
}: {
  credit: ParrotPhotoCredit;
  creditLabel?: (author: string, licence: string) => string;
  className?: string;
}) {
  const [before, after = ""] = creditLabel(credit.author, LICENCE_SLOT).split(LICENCE_SLOT);
  return (
    <figcaption className={cn("mt-2 text-center text-[11px] leading-snug text-muted-foreground", className)} data-testid="artist-photo-credit">
      {before}
      {credit.licenceUrl ? (
        <a href={credit.licenceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground" data-testid="artist-photo-licence">
          {credit.licence}
        </a>
      ) : (
        credit.licence
      )}
      {after}
    </figcaption>
  );
}

/** The round picture of an artist page: the artist's photo when it has one, with its credit line under it. */
export function ParrotArtistPageCover({
  id,
  src,
  credit,
  creditLabel,
  fetching = false,
}: {
  id: string;
  src?: string | null;
  credit?: ParrotPhotoCredit | null;
  creditLabel?: (author: string, licence: string) => string;
  /** PAR-UP-07: the photo is still being fetched: a shimmer instead of the drawn picture. */
  fetching?: boolean;
}) {
  const cover = <ParrotCover seed={id} src={src} fetching={fetching} className="w-40" rounded="rounded-full" />;
  if (!src || !credit) return cover;
  return (
    <figure className="w-40 shrink-0">
      {cover}
      <ParrotPhotoCreditLine credit={credit} creditLabel={creditLabel} />
    </figure>
  );
}

/** One tab of a page's tab line: its name and how many things it holds ("Albums 7"). */
export type ParrotPageTab<Id extends string> = { id: Id; label: string; count: number; testId?: string };

/**
 * The tab line under an artist page's header (PAR-LIB-11): each tab's name with its count beside it, the open tab
 * underlined in green, a thin line under the whole row.
 */
export function ParrotPageTabs<Id extends string>({ tabs, active, onChange, label, testId }: { tabs: readonly ParrotPageTab<Id>[]; active: Id; onChange: (id: Id) => void; label: string; testId?: string }) {
  return (
    <div className="mb-4 flex gap-[22px] border-b border-border" role="tablist" aria-label={label} data-testid={testId}>
      {tabs.map((tab) => {
        const open = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={open}
            className={cn("px-0.5 pb-2.5 text-sm font-bold text-muted-foreground hover:text-foreground", open && "text-foreground shadow-[inset_0_-3px_0_hsl(var(--primary))]")}
            onClick={() => {
              console.info("[parrot-library] page tab", tab.id);
              onChange(tab.id);
            }}
            data-testid={tab.testId}
            data-state={open ? "active" : "inactive"}
          >
            {tab.label}
            <small className="ml-1.5 text-xs font-semibold text-muted-foreground">{tab.count}</small>
          </button>
        );
      })}
    </div>
  );
}

export type ParrotSongListTrack = {
  id: string;
  title: string;
  artistName?: string | null;
  /** The song's artist and album, so their names open their pages (PAR-NAV-05); '' or absent: plain text. */
  artistId?: string | null;
  albumTitle?: string | null;
  albumId?: string | null;
  durationMs: number | null;
  /** PAR-FIELD-02: the song's tempo, shown in the BPM column; none until measured, or when no beat was found ("—"). */
  bpm?: number | null;
  /** PAR-FIELD-01: the song's values for the user's fields, by field id. */
  fields?: Readonly<Record<string, ParrotSongFieldStored>>;
  /** The release year, shown in the Songs list's Year column (PAR-LIB-08); absent or 0: none. */
  year?: number | null;
  /** Kept as is at import, matched to nothing: the row says so (PAR-UP-05). */
  unidentified?: boolean;
};

/** Where a song row's artist and album names lead (PAR-NAV-05). */
export type ParrotNameLinks = { onOpenArtist: (id: string) => void; onOpenAlbum: (id: string) => void };

/**
 * The Songs list's own columns (PAR-LIB-08): which optional columns show, the order the list is in (the arrow on its
 * column), what a click on a column's name does, and the ⚙ chooser at the header row's end.
 */
export type ParrotSongColumnsControl = {
  /** The optional columns shown, in any order: the list draws them in `parrotSongColumns` order. Title always shows. */
  shown: readonly ParrotSongColumn[];
  /** The order the list is sorted in when it belongs to a column (`parrotSongSortArrow`); null: no arrow. */
  sorted: ParrotSongOrder | null;
  /** A click on a column's name (`nextParrotSongPrefs`). */
  onSort: (field: ParrotSongFieldId) => void;
  /** The chooser's new set of optional columns. */
  onChange: (columns: ParrotSongColumn[]) => void;
  /** The user's own fields (PAR-FIELD-01): each is a column the chooser offers, after the built-in ones. */
  fields: readonly ParrotSongFieldDef[];
  labels: {
    year: string;
    bpm: string;
    /** A yes/no field's cell. */
    yes: string;
    no: string;
    /** The ⚙ button's name and the chooser's title. */
    chooseColumns: string;
    done: string;
    close: string;
    /** A sorted column's name for screen readers: "{column}, sorted ascending". */
    sortedAsc: (column: string) => string;
    sortedDesc: (column: string) => string;
  };
};

type ParrotSongListProps<T extends ParrotSongListTrack> = {
  tracks: T[];
  /** The song playing now, if it is in this list. */
  playingId: string | undefined;
  /** The equaliser moves only while the music really plays. */
  playing: boolean;
  showAlbum: boolean;
  /** Column titles and the play button's and row's names, already translated. */
  labels: {
    song: string;
    artist: string;
    album: string;
    time: string;
    unknownArtist: string;
    play: (title: string) => string;
    /** The name of the playing song's button and row, which pause it. */
    pause: (title: string) => string;
    /** The note on a song of the album the user does not have (PAR-LIB-05); needed with `rows`. */
    missing?: string;
    /** The mark on a song kept as is at import (PAR-UP-05). */
    unidentified?: string;
    /** The name of a row's "…" ("More actions for {title}"); needed with `menu`. */
    more?: (title: string) => string;
  };
  /** Plays this list from the picked song: the rest of the list follows in the queue. */
  onPlay: (index: number) => void;
  /** Pauses or resumes the song playing now: what its row and its play button do (PAR-PLAY-10). */
  onToggle: () => void;
  /** What a row shows at its end before its "…" (the heart, the offline mark); `index` is the row's place in the list. */
  actions?: (track: T, index: number) => ReactNode;
  /**
   * The row's "…" menu (PAR-PLAY-14), also opened by a right-click on the row: the song's actions, built only when the
   * menu opens. `index` is the row's place in `tracks`.
   */
  menu?: (track: T, index: number) => ParrotMenuItem[];
  /** Offline: the songs not kept here, greyed out and not played; their row buttons stay (PAR-OFFL-04). */
  unavailable?: (track: T) => boolean;
  testId?: string;
  rowTestId?: string;
  /**
   * An album page's rows (`albumPageRows`): the songs of `tracks` with the album's missing songs slotted in, greyed
   * and not playable (PAR-LIB-05). `onPlay` and `actions` still get each song's index in `tracks`.
   */
  rows?: ParrotAlbumRow<T>[];
  /** Makes each row's artist and album names open their pages (PAR-NAV-05). */
  links?: ParrotNameLinks;
  /** The Songs list's sortable, chosen columns (PAR-LIB-08). Absent: the fixed columns `showAlbum` picks. */
  columns?: ParrotSongColumnsControl;
  /**
   * An artist page's leading cells (PAR-LIB-11): the song's track number on its album, headed "#", in the play
   * button's place (still the button that plays the row, the equaliser while it plays), and its album's small cover
   * before the title. Absent, as on every other page: the round play button and no cover.
   */
  lead?: { heading: string; number: (track: T) => number | null | undefined; coverSrc: (track: T) => string | null | undefined };
};

/**
 * The list's columns, laid once on the list and shared by the header and every row (subgrid), so a column's
 * heading sits over its values and an `auto` column (length, buttons) is as wide in every row. Wide (the list at
 * least 32rem across): play, title, artist, album (Songs list), length, buttons. Narrow (a phone-width window): play,
 * title with the artist under it, length, and the row's buttons on a line of their own under the title — the artist
 * and album columns, or four buttons beside the title, would otherwise leave a few letters of each title. Literal
 * classes, so Tailwind finds them.
 */
const SONG_LIST_COLUMNS = {
  plain: "grid-cols-[2.5rem_minmax(0,1fr)_auto] @lg:grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1.4fr)_4rem]",
  actions: "grid-cols-[2.5rem_minmax(0,1fr)_auto] @lg:grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1.4fr)_4rem_auto]",
  album: "grid-cols-[2.5rem_minmax(0,1fr)_auto] @lg:grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_4rem]",
  albumActions: "grid-cols-[2.5rem_minmax(0,1fr)_auto] @lg:grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_4rem_auto]",
};

/** A chosen column's width when the list is wide (PAR-LIB-08), as in `SONG_LIST_COLUMNS`; the user's fields share the rest. */
const songColumnWidth = (column: ParrotSongColumn) =>
  column === "artist" || column === "album" ? "minmax(0,1.4fr)" : column === "year" || column === "duration" || column === "bpm" ? "4rem" : "minmax(0,1fr)";

/**
 * The Songs list's columns when the user picks them (PAR-LIB-08): narrow as the other lists; wide, play, title, the
 * chosen columns and an end column that holds the row's buttons and, in the header, the ⚙ chooser.
 */
const CHOSEN_COLUMNS_CLASS = "grid-cols-[2.5rem_minmax(0,1fr)_auto] @lg:grid-cols-[var(--song-cols)]";
const chosenColumnsTemplate = (shown: readonly ParrotSongColumn[]) => ["2.5rem", "minmax(0,2fr)", ...shown.map(songColumnWidth), "auto"].join(" ");

/** Where a column's cell shows: the length at every width, the others only when the list is wide; numbers right-aligned. */
const columnCellClass = (column: ParrotSongColumn, defs: readonly ParrotSongFieldDef[]) =>
  cn(column !== "duration" && "hidden @lg:block", (column === "year" || column === "duration" || column === "bpm" || parrotSongFieldDef(column, defs)?.kind === "number") && "text-right");

/** A user's field's cell (PAR-FIELD-01): the number, the day as "2026-03-12", Yes or No, the picks, the note; empty when unset. */
const songFieldText = (value: ParrotSongFieldStored | undefined, def: ParrotSongFieldDef | undefined, labels: { yes: string; no: string }): string => {
  if (value === undefined || !def) return "";
  if (typeof value === "boolean") return value ? labels.yes : labels.no;
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "number") return def.kind === "date" ? parrotDayText(value) : String(value);
  return value as string;
};

/**
 * The ⚙ at the Songs header row's end and its small panel of checkboxes (PAR-LIB-08): each tick shows or hides its
 * column at once; Title always shows.
 */
function ParrotSongColumnsChooser({ control, nameOf }: { control: ParrotSongColumnsControl; nameOf: (field: ParrotSongFieldId) => string }) {
  const [open, setOpen] = useState(false);
  const all = parrotSongColumns(control.fields);
  const toggle = (column: ParrotSongColumn, on: boolean) => {
    const next = all.filter((each) => (each === column ? on : control.shown.includes(each)));
    console.info("[parrot-library] columns", { column, on, next });
    control.onChange(next);
  };
  return (
    <>
      <button
        type="button"
        className="flex h-7 w-7 items-center justify-center rounded-full normal-case tracking-normal hover:bg-secondary hover:text-foreground"
        aria-label={control.labels.chooseColumns}
        title={control.labels.chooseColumns}
        onClick={() => setOpen(true)}
        data-testid="song-columns-button"
      >
        <Settings className="h-4 w-4" aria-hidden />
      </button>
      <LibraryModal
        open={open}
        onOpenChange={setOpen}
        title={control.labels.chooseColumns}
        closeLabel={control.labels.close}
        testId="library-columns-modal"
        footer={<LibraryModalButtons primary={{ label: control.labels.done, onClick: () => setOpen(false), testId: "library-columns-done" }} />}
      >
        <ul className="grid gap-1 text-sm">
          {(["title", ...all] as const).map((column) => (
            <li key={column}>
              <label className={cn("flex items-center gap-3 rounded-md px-2 py-2", column === "title" ? "text-muted-foreground" : "cursor-pointer hover:bg-secondary/60")}>
                <Checkbox
                  checked={column === "title" || control.shown.includes(column)}
                  disabled={column === "title"}
                  onCheckedChange={(on) => column !== "title" && toggle(column, on)}
                  data-testid={`library-column-${column}`}
                />
                {nameOf(column)}
              </label>
            </li>
          ))}
        </ul>
      </LibraryModal>
    </>
  );
}

/**
 * What inside a song row keeps its own click (PAR-PLAY-10): the play button, the name links, the row's buttons and
 * menus. Anything else in the row plays the song.
 */
const ROW_CONTROLS = "button, a, input, select, textarea, label, [role=button], [role=menuitem], [role=checkbox], [role=switch]";

/**
 * True when a click on a song row belongs to something else: a control in the row, a menu or dialog the row opened
 * (drawn in a portal, so its clicks still reach the row through React), the second click of a double-click (the
 * first one already played), or the end of a drag that selected some of the row's text.
 */
const clickIsNotForRow = (event: MouseEvent<HTMLElement>) => {
  const target = event.target as Element;
  if (!event.currentTarget.contains(target)) return true;
  if (event.detail > 1) return true;
  const control = target.closest(ROW_CONTROLS);
  if (control && control !== event.currentTarget && event.currentTarget.contains(control)) return true;
  return document.getSelection()?.isCollapsed === false;
};

/**
 * Songs one per row: play button (equaliser while playing), title, artist, album (in the Songs list), length, then the
 * heart and the row's "…" (PAR-PLAY-14). A click, Enter or Space anywhere on a row does what its play button does
 * (PAR-PLAY-10): plays the song from this list, or pauses or resumes it when it is the song playing now; the "…", a
 * right-click or the keyboard's menu key open the row's menu instead and never play. The list is a grid of rows
 * (Spotify's pattern), so each row can take the focus and still hold its own buttons.
 */
export function ParrotSongList<T extends ParrotSongListTrack>({ tracks, playingId, playing, showAlbum, labels, onPlay, onToggle, actions, menu, unavailable, rows, links, columns: chosen, lead, testId = "library-tracks", rowTestId = "library-track" }: ParrotSongListProps<T>) {
  const trailing = Boolean(actions || menu);
  // The optional columns drawn, in their fixed order: the user's pick in the Songs list, else the list's fixed set.
  const defs = chosen?.fields ?? [];
  const visible: ParrotSongColumn[] = chosen ? parrotSongColumns(defs).filter((column) => chosen.shown.includes(column)) : showAlbum ? ["artist", "album", "duration"] : ["artist", "duration"];
  const columns = chosen ? CHOSEN_COLUMNS_CLASS : SONG_LIST_COLUMNS[showAlbum ? (trailing ? "albumActions" : "album") : trailing ? "actions" : "plain"];
  const style = chosen ? ({ "--song-cols": chosenColumnsTemplate(visible) } as CSSProperties) : undefined;
  // The end column: the row's buttons, and in the Songs list the ⚙ chooser above them.
  const endColumn = trailing || Boolean(chosen);
  const builtinNames: Record<string, string> = { title: labels.song, artist: labels.artist, album: labels.album, year: chosen?.labels.year ?? "", duration: labels.time, bpm: chosen?.labels.bpm ?? "" };
  // A column's name: the list's own words for the built-in ones, the user's name for his fields (PAR-FIELD-01).
  const nameOf = (field: ParrotSongFieldId) => parrotSongFieldName(field, defs, () => "") || builtinNames[field] || "";
  // Sorting and filtering happen before: `rows` or `tracks` is the whole list, and windowing only picks which of its
  // rows to draw. Only the drawn slice becomes row objects: a scroll draws again, and 100,000 of them each time would cost.
  const rowCount = rows ? rows.length : tracks.length;
  const { start, end, before, after, ref: listRef } = useWindowedRows(rowCount);
  const drawnRows = rows ? rows.slice(start, end) : tracks.slice(start, end).map((track, drawn): ParrotAlbumRow<T> => ({ kind: "owned", track, index: start + drawn }));
  // Each row's "…" list, so a right-click on the row opens that row's list where the pointer is.
  const menus = useRef(new Map<number, ParrotMenuHandle>());
  /** A column's name in the header: a sort button with its arrow in the Songs list (PAR-LIB-08), plain text elsewhere. */
  const heading = (field: ParrotSongFieldId, className?: string) => {
    if (!chosen)
      return (
        <span key={field} className={className}>
          {nameOf(field)}
        </span>
      );
    const dir = chosen.sorted?.field === field ? chosen.sorted.dir : undefined;
    const Arrow = dir === "desc" ? ArrowDown : ArrowUp;
    return (
      <span key={field} className={cn("min-w-0", className)}>
        <button
          type="button"
          className={cn("inline-flex max-w-full items-center gap-1 uppercase hover:text-foreground", dir && "text-foreground")}
          aria-label={dir === "asc" ? chosen.labels.sortedAsc(nameOf(field)) : dir === "desc" ? chosen.labels.sortedDesc(nameOf(field)) : undefined}
          onClick={() => {
            console.info("[parrot-library] column sort click", { field, was: chosen.sorted });
            chosen.onSort(field);
          }}
          data-testid={`song-sort-${field}`}
          data-sort={dir ?? "none"}
        >
          <span className="truncate">{nameOf(field)}</span>
          {dir && <Arrow className="h-3 w-3 shrink-0" aria-hidden data-testid="song-sort-arrow" />}
        </button>
      </span>
    );
  };
  return (
    <div className="@container text-sm">
      <div className={cn("grid gap-x-3", columns)} style={style}>
        <div
          className="col-span-full grid grid-cols-subgrid items-center border-b border-border px-2 pb-2 text-[11px] font-black uppercase tracking-[0.12em] text-muted-foreground"
          aria-hidden={chosen ? undefined : true}
          data-testid={chosen ? "song-list-header" : undefined}
        >
          {lead ? <span className="text-center" data-testid="song-number-heading">{lead.heading}</span> : <span />}
          {heading("title")}
          {visible.map((column) => heading(column, columnCellClass(column, defs)))}
          {endColumn && <span className="hidden @lg:flex @lg:justify-end">{chosen && <ParrotSongColumnsChooser control={chosen} nameOf={nameOf} />}</span>}
        </div>
        {/* No scroll anchoring inside: the spacers change height as rows are measured, and Chrome would move the page by
            each change, which moves the slice again, without end (React #185, the list vanished on a fast scroll). */}
        <ol
          ref={listRef}
          className="col-span-full grid grid-cols-subgrid"
          style={{ overflowAnchor: "none" }}
          role="grid"
          aria-label={labels.song}
          aria-rowcount={rowCount}
          data-testid={testId}
          data-rows-drawn={`${start}-${end}`}
        >
          {/* The rows above the drawn ones, not in the page (PAR-PERF-01). */}
          {before > 0 && <li key="before" className="col-span-full" style={{ height: before }} aria-hidden data-testid={`${testId}-before`} />}
          {drawnRows.map((row, drawn) => {
            const at = start + drawn;
            if (row.kind === "missing") {
              const { listed } = row;
              // Like Badger's missing episodes: greyed, no play button, no actions; never in the play queue.
              return (
                <li
                  key={`missing:${listed.disc}:${listed.number}`}
                  className="col-span-full grid cursor-default grid-cols-subgrid items-center rounded-md px-2 py-1.5 opacity-40 grayscale"
                  role="row"
                  aria-disabled
                  aria-rowindex={at + 1}
                  data-row-index={at}
                  data-testid="library-missing-track"
                >
                  <span role="gridcell" className="flex h-8 w-8 items-center justify-center text-xs tabular-nums text-muted-foreground">{listed.number}</span>
                  <span role="gridcell" className="min-w-0">
                    <span className="block truncate font-medium" title={listed.title}>
                      {listed.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{labels.missing}</span>
                  </span>
                  {visible.map((column) =>
                    column === "duration" ? (
                      <span key={column} role="gridcell" className="text-right tabular-nums text-muted-foreground">
                        {formatDuration(listed.durationMs)}
                      </span>
                    ) : (
                      <span key={column} className="hidden @lg:block" />
                    )
                  )}
                  {endColumn && <span className="hidden @lg:block" />}
                </li>
              );
            }
            const { track, index: i } = row;
            return (
            // UX-CRASH-01: a song row that throws shows a placeholder in its place; the other rows stay.
            <RenderBoundary key={`${track.id}:${i}`} name={`${rowTestId}:${track.id}`} variant="item" className="col-span-full">
            {() => {
            const isCurrent = playingId === track.id;
            const away = unavailable?.(track) ?? false;
            const artist = track.artistName || labels.unknownArtist;
            const openArtist = links && track.artistId && track.artistName ? () => links.onOpenArtist(track.artistId!) : undefined;
            const openAlbum = links && track.albumId ? () => links.onOpenAlbum(track.albumId!) : undefined;
            const activate = () => (isCurrent ? onToggle() : onPlay(i));
            const name = isCurrent && playing ? labels.pause(track.title) : labels.play(track.title);
            return (
              <li
                // A playlist can hold the same song twice.
                key={`${track.id}:${i}`}
                className={cn(
                  "col-span-full grid cursor-pointer grid-cols-subgrid items-center rounded-md px-2 py-1.5 outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring",
                  isCurrent && "bg-primary/10 text-primary",
                  away && "cursor-default"
                )}
                role="row"
                tabIndex={away ? -1 : 0}
                aria-label={name}
                aria-selected={isCurrent}
                aria-disabled={away || undefined}
                onClick={(event) => {
                  if (away || clickIsNotForRow(event)) return;
                  activate();
                }}
                onKeyDown={(event) => {
                  if (away || event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                  event.preventDefault();
                  activate();
                }}
                onContextMenu={(event) => {
                  // Only the row's own right-click: one inside the open list (drawn in a portal) reaches the row too.
                  if (!menu || !event.currentTarget.contains(event.target as Node)) return;
                  const handle = menus.current.get(i);
                  if (!handle) return;
                  event.preventDefault();
                  // The keyboard's menu key (Shift+F10) gives no pointer: the list opens under the row's start instead.
                  const fromKeyboard = event.clientX === 0 && event.clientY === 0;
                  const rect = event.currentTarget.getBoundingClientRect();
                  console.info("[parrot] song row menu by right-click", track.id, fromKeyboard ? "keyboard" : "pointer");
                  handle.openAt(fromKeyboard ? rect.left + 40 : event.clientX, fromKeyboard ? rect.bottom : event.clientY, event.currentTarget);
                }}
                aria-rowindex={at + 1}
                data-row-index={at}
                data-testid={rowTestId}
                data-unavailable={away || undefined}
              >
                <span role="gridcell" className="flex">
                  <button
                    type="button"
                    className={cn("flex h-8 w-8 items-center justify-center rounded-full hover:bg-secondary", lead && "text-sm tabular-nums text-muted-foreground", lead && isCurrent && "text-primary", away && UNAVAILABLE_CLASS)}
                    aria-label={name}
                    disabled={away}
                    onClick={activate}
                    data-testid="song-play"
                  >
                    {isCurrent && playing ? <ParrotEqualizer animated /> : lead ? <span data-testid="song-number">{lead.number(track) ?? ""}</span> : <Play className="h-4 w-4 fill-current" />}
                  </button>
                </span>
                <span role="gridcell" className={cn("min-w-0", lead && "flex items-center gap-3", away && UNAVAILABLE_CLASS)}>
                  {lead && <ParrotCover seed={track.albumId ?? track.id} src={lead.coverSrc(track)} className="w-8 shrink-0 shadow-none" rounded="rounded" />}
                  <span className={cn(lead ? "min-w-0 flex-1" : "contents")}>
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium" title={track.title}>
                        {track.title}
                      </span>
                      {track.unidentified && labels.unidentified && (
                        <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-[10px] font-semibold text-muted-foreground" data-testid="song-unidentified">
                          {labels.unidentified}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground @lg:hidden" title={artist} data-testid="song-artist-under-title">
                      <ParrotNameLink onOpen={openArtist} testId="song-artist-link">
                        {artist}
                      </ParrotNameLink>
                    </span>
                  </span>
                </span>
                {visible.map((column) => {
                  if (column === "artist")
                    return (
                      <span key={column} role="gridcell" className={cn("hidden truncate text-muted-foreground @lg:block", away && UNAVAILABLE_CLASS)} title={artist}>
                        <ParrotNameLink onOpen={openArtist} testId="song-artist-link">
                          {artist}
                        </ParrotNameLink>
                      </span>
                    );
                  if (column === "album")
                    return (
                      <span key={column} role="gridcell" className={cn("hidden truncate text-muted-foreground @lg:block", away && UNAVAILABLE_CLASS)} title={track.albumTitle ?? undefined}>
                        <ParrotNameLink onOpen={openAlbum} testId="song-album-link">
                          {track.albumTitle}
                        </ParrotNameLink>
                      </span>
                    );
                  if (column === "year")
                    return (
                      <span key={column} role="gridcell" className={cn("hidden text-right tabular-nums text-muted-foreground @lg:block", away && UNAVAILABLE_CLASS)} data-testid="song-year">
                        {track.year && track.year > 0 ? track.year : ""}
                      </span>
                    );
                  if (column === "bpm")
                    return (
                      <span key={column} role="gridcell" className={cn("hidden text-right tabular-nums text-muted-foreground @lg:block", away && UNAVAILABLE_CLASS)} data-testid="song-bpm">
                        {formatParrotBpm(track.bpm)}
                      </span>
                    );
                  if (column !== "duration") {
                    const def = parrotSongFieldDef(column, defs);
                    const text = songFieldText(track.fields?.[column.slice(2)], def, chosen?.labels ?? { yes: "", no: "" });
                    return (
                      <span key={column} role="gridcell" className={cn("truncate text-muted-foreground", columnCellClass(column, defs), def?.kind === "number" && "tabular-nums", away && UNAVAILABLE_CLASS)} title={text || undefined} data-testid={`song-field-${column.slice(2)}`}>
                        {text}
                      </span>
                    );
                  }
                  return (
                    <span key={column} role="gridcell" className={cn("text-right tabular-nums text-muted-foreground", away && UNAVAILABLE_CLASS)} data-testid="song-duration">
                      {formatDuration(track.durationMs)}
                    </span>
                  );
                })}
                {trailing && (
                  <span role="gridcell" className="col-span-2 col-start-2 flex items-center @lg:col-span-1 @lg:col-start-auto @lg:justify-end" data-testid="song-row-actions">
                    {actions?.(track, i)}
                    {menu && (
                      <ParrotMenu
                        label={labels.more ? labels.more(track.title) : track.title}
                        items={() => menu(track, i)}
                        testId="song-menu"
                        align="end"
                        triggerClassName="size-8 w-8 h-8"
                        handle={(handle) => {
                          if (handle) menus.current.set(i, handle);
                          else menus.current.delete(i);
                        }}
                      />
                    )}
                  </span>
                )}
                {!trailing && chosen && <span className="hidden @lg:block" />}
              </li>
            );
            }}
            </RenderBoundary>
            );
          })}
          {/* The rows below the drawn ones. */}
          {after > 0 && <li key="after" className="col-span-full" style={{ height: after }} aria-hidden data-testid={`${testId}-after`} />}
        </ol>
      </div>
    </div>
  );
}
