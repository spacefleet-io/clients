import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AlertCircle, BookCheck, Crop as CropIcon, Disc3, Eraser, FileAudio, GripVertical, ImageUp, Pencil, SearchX, WifiOff } from "lucide-react";
import {
  Button,
  Checkbox,
  ImportReviewActions,
  ImportReviewBadge,
  ImportReviewBody,
  ImportReviewDetail,
  ImportReviewDialog,
  ImportReviewFooter,
  ImportReviewList,
  ImportReviewMatchResult,
  ImportReviewMatchSearch,
  ImportReviewNoMatch,
  ImportReviewRow,
  ImportReviewSearching,
  ImportReviewSection,
  ImportReviewSummary,
  Input,
  Spinner,
} from "@space/ui";
import { WINDOW_DROP_PASSES } from "@space/desktop-shell/window-drop";
import { ParrotCover } from "@space/ui/parrot";
import { ParrotCoverFrameDialog, ParrotFramedCover as FramedCover, type ParrotCoverFrameLabels } from "@space/ui/parrot/cover-frame";
import { ParrotPhotoCreditLine } from "@space/ui/parrot/library";
import { ParrotEditSuggestList, suggestionName, type ParrotEditSuggest } from "@space/ui/parrot/manage";
import { formatLocalizedStorage } from "@space/shared/format";
import { mergeParrotEditSuggestions, parrotAlbumArtists, parrotAlbumKey, type ParrotEditSuggestion, type ParrotTitleCleanupApplied } from "@space/parrot-core";
import type { ParrotLibraryTrack } from "@space/parrot-ingest";
import {
  useParrotAlbumSearch,
  useParrotImportReview,
  type ParrotImportCard,
  type ParrotImportFoundAlbum,
  type ParrotImportHereAlbum,
  type ParrotImportPicture,
  type ParrotImportReviewCalls,
} from "@space/parrot-ingest/review";
import type { ParrotImportScan, ParrotLanguage, ParrotScanEntry } from "../../shared/ipc";
import { parrotPlan } from "./planChange";
import { editSuggestLabels } from "./editSuggest";
import { ImportLyricsLine, ImportLyricsList } from "./ImportReviewLyrics";
import { countText, pluralForm, type Translate } from "./i18n";
import StorageUpgradeDialog from "./StorageUpgradeDialog";

/** "Frame the cover" (PAR-META-22) in the window's language, for the import dialog and Edit details. */
export const coverFrameLabels = (t: Translate): ParrotCoverFrameLabels => ({
  title: t("import.frame.title"),
  hint: t("import.frame.hint"),
  preview: t("import.frame.preview"),
  size: (picture) => t("import.frame.size", picture),
  centre: t("import.frame.centre"),
  cancel: t("import.frame.cancel"),
  use: t("import.frame.use"),
});

/** `tracks`: the library's songs, which the drop's lyrics files can go on too (PAR-LYR-09). */
type Props = {
  t: Translate;
  language: ParrotLanguage;
  scan: ParrotImportScan;
  tracks: readonly ParrotLibraryTrack[];
  onDone: () => void;
  /** Songs are going up; the album's name when they are all from one. */
  onStarted?: (name: string | null) => void;
  suggest?: ParrotEditSuggest;
  /** PAR-QUOTA-01: the songs of the albums the user left out in the upgrade window before the review: they start unticked. */
  leftOut?: ReadonlySet<string>;
  /** PAR-QUOTA-01: they saw that window and went on. */
  storageAnswered?: boolean;
};

/** What the review asks of the main process. */
const REVIEW_CALLS: ParrotImportReviewCalls & Parameters<typeof useParrotAlbumSearch>[0] = {
  matchImportAlbum: (query) => window.parrot.matchImportAlbum(query),
  stopImportAlbumMatch: (id) => window.parrot.stopImportAlbumMatch(id),
  importCover: (id) => window.parrot.importCover(id),
  importAlbumPictures: (files) => window.parrot.importAlbumPictures(files),
  importArtistPhoto: (id) => window.parrot.importArtistPhoto(id),
  importQuotaFigures: () => window.parrot.importQuotaFigures(),
  makeAutoScaleRoom: parrotPlan.autoScaleApi.makeAutoScaleRoom,
  confirmImport: (selection, lyrics) => window.parrot.confirmImport(selection, lyrics),
  cancelImport: () => window.parrot.cancelImport(),
  searchImportAlbums: (query) => window.parrot.searchImportAlbums(query),
};

/** The pause after a keystroke before the artist field asks our music library (as the edit dialog does). */
const LOOKUP_PAUSE_MS = 250;

/** The v3 drafts' field looks (Chris 2026-11-21): at rest a quiet box, on hover the input's border, while typing the ring. */
const FIELD_LOOK =
  "border-border/50 bg-muted/20 hover:border-input hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const PILL = "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-medium leading-4";

const fileName = (file: string) => file.split(/[\\/]/).pop() ?? file;
const duration = (ms: number | null) => {
  if (ms === null || !Number.isFinite(ms)) return "";
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Where a card's names come from (PAR-UP-08): one badge per album card. */
function SourcePill({ t, library }: { t: Translate; library: boolean }) {
  return library ? (
    <span className={`${PILL} border-primary/40 bg-primary/10 text-primary`} data-testid="import-source" data-source="library">
      <BookCheck className="h-3 w-3" aria-hidden />
      {t("import.source.library")}
    </span>
  ) : (
    <span className={`${PILL} border-amber-400/40 bg-amber-400/10 text-amber-200`} data-testid="import-source" data-source="file">
      <FileAudio className="h-3 w-3" aria-hidden />
      {t("import.source.file")}
    </span>
  );
}

/** A name the user can change in place: a quiet box with a pencil at rest, the input's border on hover, the ring while typing. */
function PencilField({
  label,
  value,
  onChange,
  testId,
  big,
  className,
  numeric,
  onKeyDown,
  onBlur,
  combobox,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  testId: string;
  big?: boolean;
  className?: string;
  numeric?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  combobox?: { listId: string; open: boolean; active?: string };
  children?: ReactNode;
}) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <span className="text-[11px] font-medium uppercase tracking-[0.15em] text-muted-foreground">{label}</span>
      <div className="group relative">
        <Input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-label={label}
          inputMode={numeric ? "numeric" : undefined}
          className={`${big ? "h-11 text-lg font-semibold" : "h-9"} pr-9 ${FIELD_LOOK}`}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
          data-testid={testId}
          {...(combobox
            ? {
                role: "combobox",
                autoComplete: "off",
                "aria-autocomplete": "list" as const,
                "aria-expanded": combobox.open,
                "aria-controls": combobox.open ? combobox.listId : undefined,
                "aria-activedescendant": combobox.active,
              }
            : {})}
        />
        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-muted-foreground">
          <Pencil className="h-3.5 w-3.5 opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100" aria-hidden />
        </span>
        {children}
      </div>
    </div>
  );
}

type SuggestState = { text: string; library: ParrotEditSuggestion[]; lookup: { status: "asking" } | { status: "done" } | { status: "failed"; reason: string }; found: ParrotEditSuggestion[] };

/**
 * The album's artist with the edit dialog's autocomplete (PAR-META-18): our library's artists at once, the music
 * library's after a pause. A pick fills the artist, and the album too when the pick is an album.
 */
function ArtistField({
  t,
  id,
  value,
  album,
  suggest,
  onChange,
  onPick,
}: {
  t: Translate;
  id: string;
  value: string;
  album: string;
  suggest?: ParrotEditSuggest;
  onChange: (value: string) => void;
  onPick: (artist: string, album: string | null) => void;
}) {
  const [list, setList] = useState<SuggestState | null>(null);
  const [active, setActive] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asked = useRef(0);
  const stop = () => {
    asked.current++;
    clearTimeout(timer.current ?? undefined);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const ask = (text: string) => {
    stop();
    setActive(0);
    if (!suggest || text.trim() === "") return setList(null);
    const query = { kind: "album" as const, field: "artist" as const, text, fields: { title: album, artist: text } };
    const at = asked.current;
    setList({ text, library: suggest.library(query), lookup: { status: "asking" }, found: [] });
    timer.current = setTimeout(() => {
      timer.current = null;
      suggest.lookup(query).then(
        (found) => at === asked.current && setList((open) => open && { ...open, lookup: { status: "done" }, found }),
        (reason: unknown) => at === asked.current && setList((open) => open && { ...open, lookup: { status: "failed", reason: reason instanceof Error ? reason.message : String(reason) } }),
      );
    }, LOOKUP_PAUSE_MS);
  };
  const close = () => {
    stop();
    setList(null);
  };
  const shown = list ? mergeParrotEditSuggestions(list.library, list.found) : null;
  const options = shown ? [...shown.all, ...shown.field] : [];
  const pick = (s: ParrotEditSuggestion) => {
    close();
    onPick(suggestionName(s, "artist"), s.kind === "artist" ? null : (s.album?.title ?? null));
  };
  const listId = `import-artist-${id}`;
  const open = Boolean(list && shown && (options.length > 0 || list.lookup.status !== "done"));
  return (
    <PencilField
      label={t("import.review.artist")}
      value={value}
      onChange={(next) => {
        onChange(next);
        ask(next);
      }}
      testId="import-field-artist"
      className="min-w-0 flex-1"
      onBlur={close}
      combobox={suggest ? { listId, open, active: open && options[active] ? `${listId}-${active}` : undefined } : undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape" && list) {
          event.preventDefault();
          close();
        } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && options.length) {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          setActive((at) => (at + step + options.length) % options.length);
        } else if (event.key === "Enter" && list && options[active]) {
          event.preventDefault();
          pick(options[active]);
        }
      }}
    >
      {open && list && shown ? (
        <ParrotEditSuggestList
          id={listId}
          kind="album"
          field="artist"
          text={list.text}
          suggestions={shown}
          lookup={list.lookup}
          active={active}
          labels={editSuggestLabels(t)}
          fieldLabels={{ title: t("import.review.album"), artist: t("import.review.artist"), album: t("import.review.album"), albumArtist: t("import.review.artist") }}
          coverUrl={suggest?.coverUrl}
          onActive={setActive}
          onPick={pick}
        />
      ) : null}
    </PencilField>
  );
}

/**
 * "Here's what I found in your music folder" (PAR-UP-08, Chris's v3 approval 2026-11-21): the albums show at once as
 * the files' tags name them, and each looks itself up in our music library on its own, a few at a time. An album
 * still looking up has its own "Import as is", which stops only its lookup; one the lookup finds nothing for goes in as
 * is by itself, so a lookup never blocks the import. A found album becomes the library's album card ("Check" when some
 * songs differ a little, its missing tracks greyed); songs it placed nowhere stay in their file album. Every card says
 * where its names come from and lets the user change the album, its artist (with the edit dialog's autocomplete), its
 * year and each song's name; the cover is its own picker (pictures in the files, an image file, and "Frame the cover",
 * PAR-META-22); a file album's songs reorder by dragging and their numbers follow. Import turns on once no album is
 * looking up; it uploads only the ticked songs, Cancel nothing. Built on the family's import review (REL-FAM-02).
 */
export default function ImportReview({ t, language, scan, tracks, onDone, onStarted, suggest, leftOut, storageAnswered }: Props) {
  const review = useParrotImportReview({ scan, tracks, calls: REVIEW_CALLS, leftOut, storageAnswered, onDone, onStarted });
  const { cards, current, looking, pending, importing, importingBytes, keptLyrics, lyrics, goesIn, photos, busy, quotaAsk } = review;
  const { isTicked, isCheck, onTracksOf, cardTitle, cardArtist, cardYear, coverOf, setTicked, stopLookup, typeAlbum } = review;
  /** The card whose cover menu is open. */
  const [coverMenuOf, setCoverMenuOf] = useState<string | null>(null);
  const [framing, setFraming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  /** The "Also on" line under a flagged song: Keep here (the default) or Move there on its album, Move back on the other. */
  const alsoOnLine = (entry: ParrotScanEntry) => {
    const also = review.alsoOnOf(entry.file);
    if (!also) return null;
    const line = "flex flex-wrap items-center gap-2 border-b border-border/30 bg-amber-400/5 py-1.5 pl-[4.75rem] pr-3 text-xs last:border-b-0";
    const { album, taken } = also;
    if (also.state === "moved") {
      return (
        <div key={`also-${entry.file}`} className={line} data-testid="import-also-on" data-file={entry.file} data-state="moved">
          <span className="text-muted-foreground">{t("import.match.movedFrom", { album })}</span>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={taken}
            title={taken ? t("import.match.moveThereTaken") : undefined}
            onClick={() => review.moveAlsoOn(entry.file, "home")}
            data-testid="import-also-back"
          >
            {t("import.match.moveBack")}
          </Button>
        </div>
      );
    }
    const { n, total } = also;
    const choice = "h-7 rounded-md px-2.5 text-xs";
    return (
      <div key={`also-${entry.file}`} className={line} data-testid="import-also-on" data-file={entry.file} data-state="kept">
        <span className="text-amber-200">{t("import.match.alsoOn", { album })}</span>
        <span className="inline-flex rounded-lg border border-border/60 p-0.5" role="group" aria-label={t("import.match.alsoOn", { album })}>
          <button type="button" aria-pressed className={`${choice} bg-muted text-foreground`} data-testid="import-also-keep">
            {t("import.match.keepHere")}
          </button>
          <button
            type="button"
            aria-pressed={false}
            disabled={taken}
            title={taken ? t("import.match.moveThereTaken") : undefined}
            className={`${choice} text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50`}
            onClick={() => review.moveAlsoOn(entry.file, "there")}
            data-testid="import-also-move"
          >
            {total > 0 ? t(`import.match.moveThereCount.${pluralForm(language, total)}`, { album, n, total }) : t("import.match.moveThere", { album })}
          </button>
        </span>
      </div>
    );
  };

  /**
   * PAR-UP-06 (Chris 2026-11-12): who a found album is by: each artist's small round photo (or the drawn picture the
   * library shows for it) and name; a Commons photo's credit under them (PAR-META-15). `action` sits at the right end
   * of that same line (Chris 2026-11-27: "Not this album" on the album's line, not alone under it); long names
   * truncate before they push it.
   */
  const albumArtists = (found: ParrotImportFoundAlbum, action?: ReactNode) => {
    const artists = parrotAlbumArtists(found.album);
    const credited = artists.flatMap((artist) => {
      const credit = artist.id ? photos[artist.id] : undefined;
      return credit?.photo && credit.credit ? [{ key: artist.id ?? artist.name, credit: credit.credit }] : [];
    });
    return (
      <div>
        <div className="flex items-center gap-3" data-testid="import-match-header">
          <div className="flex min-w-0 flex-1 items-center gap-x-4 text-sm" data-testid="import-match-artists">
            {artists.map((artist) => {
              const photo = artist.id ? photos[artist.id] : undefined;
              return (
                <span
                  key={artist.id ?? artist.name}
                  className="flex min-w-0 items-center gap-2"
                  data-testid="import-match-artist"
                  data-artist={artist.name}
                  data-photo={artist.id && !photo ? "loading" : photo?.photo ? "found" : "none"}
                >
                  <span className="h-7 w-7 shrink-0">
                    <ParrotCover seed={artist.id ?? artist.name} src={photo?.photo ?? null} className="w-full shadow-none" rounded="rounded-full" />
                  </span>
                  <span className="truncate text-foreground" title={artist.name}>
                    {artist.name}
                  </span>
                </span>
              );
            })}
            {found.album.year ? (
              <span className="shrink-0" data-testid="import-match-year">
                {found.album.year}
              </span>
            ) : null}
          </div>
          {action}
        </div>
        {credited.map(({ key, credit }) => (
          <ParrotPhotoCreditLine key={key} credit={credit} creditLabel={(author, licence) => t("library.photoCredit", { author, licence })} className="mt-1 text-left" />
        ))}
      </div>
    );
  };

  /** The cover is the picker (Chris v3): a click, Enter or Space opens its menu; hover and focus say what it does. */
  const coverPicker = (card: ParrotImportCard) => {
    const shown = coverOf(card);
    const pictures = review.picturesOf(card);
    const menuOpen = coverMenuOf === card.key;
    const closeMenu = () => setCoverMenuOf(null);
    const choose = (picture: ParrotImportPicture | null) => {
      review.chooseCover(card, picture);
      closeMenu();
    };
    return (
      <div className="relative w-40 shrink-0">
        <button
          type="button"
          aria-label={t("import.cover.change")}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          className={`group relative block w-full rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
            menuOpen ? "ring-2 ring-ring ring-offset-2 ring-offset-background" : ""
          }`}
          onClick={() => setCoverMenuOf(menuOpen ? null : card.key)}
          data-testid="import-cover-button"
          data-framed={shown.crop ? "true" : undefined}
        >
          <FramedCover src={shown.src} crop={shown.crop} className="aspect-square w-full rounded-lg shadow-lg" />
          <span
            className={`absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-lg bg-black/55 text-sm font-medium text-white transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${
              menuOpen ? "opacity-100" : "opacity-0"
            }`}
          >
            <ImageUp className="h-5 w-5" aria-hidden />
            {t("import.cover.change")}
          </span>
        </button>
        {menuOpen ? (
          <>
            <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 z-40 cursor-default" onClick={closeMenu} />
            <div
              role="menu"
              className="absolute left-0 top-full z-50 mt-2 w-80 space-y-3 rounded-xl border border-border bg-popover p-3 text-sm shadow-xl"
              onKeyDown={(event) => event.key === "Escape" && closeMenu()}
              data-testid="import-cover-menu"
            >
              {card.kind === "library" && card.found.cover ? (
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted/40"
                  onClick={() => choose(null)}
                  data-testid="import-cover-library"
                >
                  <img src={card.found.cover} alt="" className="h-8 w-8 rounded object-cover" />
                  {t("import.cover.library")}
                </button>
              ) : null}
              <div className="text-[11px] uppercase tracking-[0.15em] text-muted-foreground">
                {pictures === undefined ? <Spinner size="sm" /> : pictures.length ? t("import.cover.pictures", { n: pictures.length }) : t("import.cover.noPictures")}
              </div>
              {pictures?.length ? (
                <div className="flex flex-wrap gap-2">
                  {pictures.map((picture) => (
                    <button
                      key={picture.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={shown.picture?.id === picture.id}
                      aria-label={`${picture.width} × ${picture.height}`}
                      title={`${picture.width} × ${picture.height}`}
                      className={`h-16 w-16 overflow-hidden rounded-md border-2 ${shown.picture?.id === picture.id ? "border-primary" : "border-transparent hover:border-input"}`}
                      onClick={() => choose(picture)}
                      data-testid="import-cover-picture"
                    >
                      <img src={picture.data} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted/40"
                onClick={async () => {
                  closeMenu();
                  const picture = await window.parrot.pickImportCoverImage().catch((error: unknown) => {
                    console.warn("[import-review] image pick failed", error);
                    return null;
                  });
                  if (picture) review.addPicture(card, picture);
                }}
                data-testid="import-cover-choose"
              >
                <ImageUp className="h-4 w-4" aria-hidden />
                {t("import.cover.choose")}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!shown.src}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted/40 disabled:opacity-50"
                onClick={() => {
                  closeMenu();
                  setFraming(card.key);
                }}
                data-testid="import-cover-frame"
              >
                <CropIcon className="h-4 w-4" aria-hidden />
                {t("import.cover.frame")}
              </button>
            </div>
          </>
        ) : null}
      </div>
    );
  };

  /** A strip under the album's names: still looking up (with "Import as is"), found nothing, or could not ask. */
  const strip = (card: ParrotImportCard) => {
    if (card.state === "searching") {
      return (
        <div className="flex items-center gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm" data-testid="import-lookup-strip" data-state="searching">
          <Spinner size="sm" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{t("import.lookup.searchingTitle")}</div>
            <div className="text-muted-foreground">{t("import.lookup.searchingHint")}</div>
          </div>
          <Button size="sm" variant="outline" onClick={() => stopLookup(card)} data-testid="import-lookup-as-is">
            {t("import.lookup.asIs")}
          </Button>
        </div>
      );
    }
    if (card.state === "notfound" || card.state === "failed") {
      return (
        <div className="flex items-center gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm" data-testid="import-lookup-strip" data-state={card.state}>
          {card.state === "failed" ? <WifiOff className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <SearchX className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
          <div className="min-w-0 flex-1">
            <div className="font-medium">{t(card.state === "failed" ? "import.lookup.failed" : "import.lookup.notFound")}</div>
            <div className="text-muted-foreground">{t(card.state === "failed" ? "import.lookup.failedHint" : "import.lookup.notFoundHint")}</div>
          </div>
        </div>
      );
    }
    return null;
  };

  /** One song row: its untick box, its number, its name to change, its file and length; a file album's row drags. */
  const songRow = (card: ParrotImportCard, entry: ParrotScanEntry, index: number, number: string) => {
    const on = isTicked(entry.file);
    const title = review.songTitle(card, entry);
    const movable = card.kind === "file";
    return (
      <Fragment key={entry.file}>
      <div
        className={`grid grid-cols-[1.25rem_1.25rem_1.75rem_1fr_2.75rem] items-center gap-2 border-b border-border/30 px-3 py-1.5 last:border-b-0 ${dragging === entry.file ? "opacity-40" : ""} ${on ? "" : "opacity-60"}`}
        onDragOver={
          movable && dragging
            ? (event) => {
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                setDropAt(index + (event.clientY > rect.top + rect.height / 2 ? 1 : 0));
              }
            : undefined
        }
        onDrop={
          movable && dragging
            ? (event) => {
                event.preventDefault();
                if (dropAt !== null) review.moveSong(card, dragging, dropAt);
                setDragging(null);
                setDropAt(null);
              }
            : undefined
        }
        data-testid="import-review-song"
        data-file={entry.file}
        data-track={number}
        data-sure={card.kind === "library" ? String(review.isSure(entry.file)) : undefined}
      >
        {movable ? (
          <span
            role="button"
            tabIndex={0}
            draggable
            aria-label={t("import.review.move", { title })}
            className="cursor-grab text-muted-foreground hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", entry.file);
              const row = event.currentTarget.parentElement;
              if (row) event.dataTransfer.setDragImage(row, 12, row.clientHeight / 2);
              setDragging(entry.file);
            }}
            onDragEnd={() => {
              setDragging(null);
              setDropAt(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              review.moveSong(card, entry.file, event.key === "ArrowUp" ? index - 1 : index + 2);
            }}
            data-testid="import-song-grip"
          >
            <GripVertical className="h-4 w-4" aria-hidden />
          </span>
        ) : (
          <span />
        )}
        <Checkbox checked={on} aria-label={title} onCheckedChange={(next) => setTicked([entry.file], next)} data-testid="import-review-check" />
        <span className="text-right text-sm tabular-nums text-muted-foreground" data-testid="import-song-number">
          {number}
        </span>
        <div className="min-w-0">
          <div className="group relative">
            <Input
              value={title}
              onChange={(event) => review.typeSong(entry.file, event.target.value)}
              aria-label={t("import.review.songName", { n: number })}
              className={`h-9 pr-9 ${FIELD_LOOK}`}
              data-testid="import-song-title"
            />
            <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-muted-foreground">
              <Pencil className="h-3.5 w-3.5 opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100" aria-hidden />
            </span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={entry.file}>
            {fileName(entry.file)}
          </div>
        </div>
        <span className="text-right text-xs tabular-nums text-muted-foreground">{duration(entry.durationMs)}</span>
      </div>
      <ImportLyricsLine t={t} lyrics={lyrics} songFile={entry.file} />
      </Fragment>
    );
  };
  const dropLine = (at: number) => (dragging && dropAt === at ? <div key={`drop-${at}`} className="mx-3 my-0.5 h-0.5 rounded-full bg-primary" data-testid="import-drop-line" /> : null);

  const songsBox = (card: ParrotImportCard) => {
    if (card.kind === "file") {
      const numberOf = (entry: ParrotScanEntry) => review.slotOf(entry.file)?.number ?? 0;
      return (
        <div className="space-y-2" data-testid="import-songs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">{t("import.review.songsCount", { n: card.files.length })}</span>
            <span className="ml-auto text-xs text-muted-foreground">{t("import.review.dragHint")}</span>
          </div>
          <div className="rounded-lg border border-border/60" onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDropAt(null)}>
            {card.files.map((entry, index) => [dropLine(index), songRow(card, entry, index, numberOf(entry) > 0 ? String(numberOf(entry)) : "–")])}
            {dropLine(card.files.length)}
          </div>
        </div>
      );
    }
    const { found } = card;
    const rows = review.trackRows(card);
    return (
      <div className="space-y-2" data-testid="import-match-tracks">
        <span className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
          {t(`import.match.tracks.${pluralForm(language, found.album.tracks.length)}`, { n: found.album.tracks.length })}
        </span>
        <div className="rounded-lg border border-border/60">
          {rows.tracks.map(({ track, entry }, index) =>
            entry ? (
              [songRow(card, entry, index, String(track.number)), alsoOnLine(entry)]
            ) : (
              <div
                key={`${track.disc}:${track.number}`}
                className="grid grid-cols-[1.25rem_1.25rem_1.75rem_1fr_2.75rem] items-center gap-2 border-b border-border/30 px-3 py-2 text-sm text-muted-foreground/60 last:border-b-0"
                data-testid="import-match-track-missing"
                data-track={String(track.number)}
              >
                <span />
                <span />
                <span className="text-right tabular-nums">{track.number}</span>
                <div className="min-w-0">
                  <div className="truncate">{track.title}</div>
                  <div className="text-[11px]">{t("import.match.notImported")}</div>
                </div>
                <span className="text-right text-xs tabular-nums">{duration(track.durationMs ?? null)}</span>
              </div>
            ),
          )}
          {rows.added.map((entry, index) => [songRow(card, entry, found.album.tracks.length + index, "+"), alsoOnLine(entry)])}
        </div>
      </div>
    );
  };

  const cleanupText = ({ rule, text, count }: ParrotTitleCleanupApplied) => {
    if (rule === "full-album") return t("import.cleanup.album", { text });
    return t(`import.cleanup.${rule === "artist-prefix" ? "start" : "end"}.${pluralForm(language, count)}`, { text, n: count });
  };

  /** PAR-META-23: what the review took off a file album's names, each with its own Undo (and Redo once undone). */
  const cleanupNotice = (card: ParrotImportCard) => {
    const applied = review.cleanupsOf(card);
    if (applied.length === 0) return null;
    return (
      <div className="space-y-1 rounded-lg border border-border/60 bg-muted/30 px-3 py-2" data-testid="import-cleanups">
        <div className="text-[11px] font-medium uppercase tracking-[0.15em] text-muted-foreground">{t("import.cleanup.title")}</div>
        {applied.map((cleanup) => (
          <div key={cleanup.rule} className="flex items-center gap-3 text-sm" data-testid="import-cleanup" data-rule={cleanup.rule} data-undone={cleanup.undone ? "true" : undefined}>
            <Eraser className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className={`min-w-0 flex-1 ${cleanup.undone ? "text-muted-foreground line-through" : ""}`}>{cleanupText(cleanup)}</span>
            <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={() => review.toggleCleanup(card, cleanup.rule)} data-testid="import-cleanup-undo">
              {t(cleanup.undone ? "import.cleanup.redo" : "import.cleanup.undo")}
            </Button>
          </div>
        ))}
      </div>
    );
  };

  const searchingDetail = (card: ParrotImportCard) => (
    <div className="space-y-5" data-testid="import-album-detail" data-state="searching">
      <div className="flex gap-5">
        <FramedCover src={coverOf(card).src} crop={null} className="aspect-square w-36 shrink-0 rounded-lg shadow-lg" />
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.15em] text-muted-foreground">
            <Disc3 className="h-3.5 w-3.5" aria-hidden />
            {t("import.match.album")}
          </div>
          <div className="text-2xl font-semibold">{cardTitle(card)}</div>
          <div className="text-sm text-muted-foreground">{[cardArtist(card), cardYear(card)].filter(Boolean).join(" · ")}</div>
          <div className="text-sm text-muted-foreground">
            {countText(language, t, "song", card.files.length)} · {formatLocalizedStorage(card.files.reduce((sum, entry) => sum + entry.size, 0), language)}
          </div>
        </div>
      </div>
      {strip(card)}
      {cleanupNotice(card)}
      <div className="rounded-lg border border-border/60">
        {card.files.map((entry) => (
          <div key={entry.file} className="flex items-center gap-3 border-b border-border/30 px-3 py-2 text-sm last:border-b-0" data-testid="import-review-song" data-file={entry.file}>
            <Checkbox checked={isTicked(entry.file)} aria-label={entry.title} onCheckedChange={(next) => setTicked([entry.file], next)} data-testid="import-review-check" />
            <span className="w-6 text-right tabular-nums text-muted-foreground">{entry.number || ""}</span>
            <div className="min-w-0 flex-1 truncate">{entry.title}</div>
            <span className="text-xs tabular-nums text-muted-foreground">{duration(entry.durationMs)}</span>
          </div>
        ))}
      </div>
    </div>
  );

  const albumDetail = (card: ParrotImportCard) => {
    if (card.state === "searching") return searchingDetail(card);
    const check = isCheck(card);
    // This import's other albums with free tracks, one click away (PAR-UP-10).
    const here = review.hereFor(card);
    return (
      <div className="space-y-5" data-testid="import-album-detail" data-state={card.state} data-album={cardTitle(card)}>
        <div className="flex gap-5">
          {coverPicker(card)}
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.15em] text-muted-foreground">
              <Disc3 className="h-3.5 w-3.5" aria-hidden />
              {t("import.match.album")}
              <span className="normal-case tracking-normal">
                <SourcePill t={t} library={card.kind === "library"} />
              </span>
            </div>
            <PencilField label={t("import.review.album")} value={cardTitle(card)} onChange={(value) => typeAlbum(card, "album", value)} testId="import-field-album" big />
            <div className="flex gap-3">
              <ArtistField
                key={card.key}
                t={t}
                id={card.key.replace(/[^a-z0-9]/gi, "")}
                value={cardArtist(card)}
                album={cardTitle(card)}
                suggest={suggest}
                onChange={(value) => typeAlbum(card, "artist", value)}
                onPick={(artist, album) => review.pickArtist(card, artist, album)}
              />
              <PencilField label={t("import.review.year")} value={cardYear(card)} onChange={(value) => typeAlbum(card, "year", value)} testId="import-field-year" className="w-28" numeric />
            </div>
            <div className="text-sm text-muted-foreground">
              {countText(language, t, "song", card.files.length)} · {formatLocalizedStorage(card.files.reduce((sum, entry) => sum + entry.size, 0), language)}
            </div>
          </div>
        </div>
        {card.kind === "library" ? (
          <div className="space-y-3" data-testid="import-match-album" data-album={card.found.album.title}>
            {albumArtists(
              card.found,
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0 whitespace-nowrap text-muted-foreground"
                onClick={() => review.clearMatch(card)}
                data-testid="import-match-clear"
              >
                {t("import.match.clear")}
              </Button>,
            )}
            {check ? <ImportReviewNoMatch icon={<AlertCircle className="h-4 w-4" />} title={t("import.match.check")} hint={t("import.match.checkHint")} data-testid="import-match-check" /> : null}
            {check ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => review.confirmMatch(card)} data-testid="import-match-confirm">
                  {t("import.match.looksRight")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            {strip(card)}
            {cleanupNotice(card)}
          </>
        )}
        {songsBox(card)}
        <AlbumSearch
          key={card.key}
          t={t}
          language={language}
          label={t("import.match.search")}
          artist={cardArtist(card)}
          album={cardTitle(card)}
          here={here}
          startOpen={check && here.length > 0}
          onChoose={(picked) => review.chooseAlbum(card, picked)}
        />
      </div>
    );
  };

  const framingCard = framing ? cards.find((card) => card.key === framing) : undefined;
  const framingCover = framingCard ? coverOf(framingCard) : null;

  return (
    <ImportReviewDialog
      open
      onOpenChange={(open) => {
        if (!open && !framing) void review.cancel();
      }}
      title={t("import.review.heading")}
      data-testid="import-review"
      // UX-ADD-01: songs dropped on the window while this dialog is open wait behind the import; it takes no file drop.
      {...WINDOW_DROP_PASSES}
      // PAR-TOUR-01 step 2: the first-open tour shows its card in this dialog.
      data-tour="import-review"
    >
      <ImportReviewBody>
        {scan.entries.length === 0 ? (
          scan.lyrics.length > 0 ? (
            <ImportReviewList className="flex-1" data-testid="import-review-list">
              <ImportLyricsList t={t} lyrics={lyrics} all />
            </ImportReviewList>
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-muted-foreground">{t("import.review.empty")}</div>
          )
        ) : (
          <>
            <ImportReviewList data-testid="import-review-list">
              {/* Only the box ticks or unticks every song; its words do nothing (Chris 2026-11-11). */}
              <div className="flex items-center gap-3 border-b border-border/50 px-4 py-3 text-sm">
                <Checkbox
                  checked={importing.length === scan.entries.length}
                  aria-label={t("import.review.all")}
                  onCheckedChange={(on) => setTicked(scan.entries.map((entry) => entry.file), on)}
                  data-testid="import-review-all"
                />
                <span data-testid="import-review-all-label">{t("import.review.all")}</span>
              </div>
              {cards.map((card) => {
                const paths = card.files.map((entry) => entry.file);
                const shown = coverOf(card);
                const check = isCheck(card);
                const onTracks = onTracksOf(card);
                const incomplete = card.kind === "library" && card.found.tracklistKnown && onTracks < card.found.album.tracks.length;
                const year = cardYear(card);
                return (
                  <ImportReviewRow
                    key={card.key}
                    selected={current?.key === card.key}
                    onSelect={() => {
                      review.select(card);
                      setCoverMenuOf(null);
                    }}
                    icon={<FramedCover src={shown.src} crop={shown.crop} className="h-10 w-10 shrink-0 rounded" />}
                    title={cardTitle(card)}
                    titleText={cardTitle(card)}
                    data-testid="import-review-album"
                    data-state={card.state}
                    data-match={card.kind === "library" ? "found" : undefined}
                    data-album={cardTitle(card)}
                    trailing={
                      <Checkbox
                        checked={paths.every(isTicked)}
                        aria-label={cardTitle(card)}
                        onClick={(event) => event.stopPropagation()}
                        onCheckedChange={(next) => setTicked(paths, next)}
                        data-testid="import-review-album-check"
                      />
                    }
                  >
                    <div className="mt-1 truncate text-xs text-muted-foreground">{[cardArtist(card), year].filter(Boolean).join(" · ")}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {card.state === "searching" ? (
                        <>
                          <ImportReviewBadge data-testid="import-album-looking">
                            <span className="inline-flex items-center gap-1.5">
                              <Spinner size="sm" />
                              {t("import.lookup.looking")}
                            </span>
                          </ImportReviewBadge>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            onClick={(event) => {
                              event.stopPropagation();
                              stopLookup(card);
                            }}
                            data-testid="import-album-as-is"
                          >
                            {t("import.lookup.asIs")}
                          </Button>
                        </>
                      ) : (
                        <SourcePill t={t} library={card.kind === "library"} />
                      )}
                      {check ? (
                        <ImportReviewBadge tone="attention" data-testid="import-album-check">
                          {t("import.match.check")}
                        </ImportReviewBadge>
                      ) : null}
                      {incomplete && card.kind === "library" ? (
                        <ImportReviewBadge data-testid="import-album-incomplete">
                          {t(`import.match.incomplete.${pluralForm(language, card.found.album.tracks.length)}`, {
                            have: onTracks,
                            total: card.found.album.tracks.length,
                          })}
                        </ImportReviewBadge>
                      ) : null}
                    </div>
                  </ImportReviewRow>
                );
              })}
              {scan.unreadable.length > 0 ? (
                <ImportReviewSection tone="attention" data-testid="import-review-unreadable">
                  {t(`import.review.unreadable.${pluralForm(language, scan.unreadable.length)}`, { n: scan.unreadable.length })}
                </ImportReviewSection>
              ) : null}
              <ImportLyricsList t={t} lyrics={lyrics} all={false} />
            </ImportReviewList>
            <ImportReviewDetail>{current ? albumDetail(current) : null}</ImportReviewDetail>
          </>
        )}
      </ImportReviewBody>
      <ImportReviewFooter>
        <ImportReviewSummary data-testid="import-review-summary">
          {scan.entries.length > 0
            ? t(`import.review.summary.${pluralForm(language, scan.entries.length)}`, {
                selected: importing.length,
                total: scan.entries.length,
                size: formatLocalizedStorage(importingBytes, language),
              })
            : null}
          {keptLyrics.length > 0 ? (
            <div className={scan.entries.length > 0 ? "text-xs" : undefined} data-testid="import-review-lyrics-count">
              {t(`import.lyrics.count.${pluralForm(language, keptLyrics.length)}`, { n: keptLyrics.length })}
            </div>
          ) : null}
          {looking > 0 ? (
            <div className="text-xs" data-testid="import-review-still-looking">
              {t(looking === 1 ? "import.review.stillLooking.one" : "import.review.stillLooking.other", { n: looking })}
            </div>
          ) : null}
          {pending.length > 0 ? (
            <div className="text-xs text-amber-300" data-testid="import-review-to-check">
              {t(`import.review.toCheck.${pluralForm(language, pending.length)}`, { n: pending.length })}
            </div>
          ) : null}
          {goesIn.length > 0 ? (
            <div className="text-xs" data-testid="import-review-goes-in">
              {t(`import.review.goesIn.${pluralForm(language, goesIn.length)}`, { n: goesIn.length, albums: goesIn.join(", ") })}
            </div>
          ) : null}
        </ImportReviewSummary>
        {review.quotaCheckFailed ? (
          <p className="flex items-center gap-2 text-xs text-destructive" role="alert" data-testid="import-quota-check-failed">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            {t("import.quota.checkFailed")}
          </p>
        ) : null}
        {review.confirmFailed ? (
          <p className="flex items-center gap-2 text-xs text-destructive" role="alert" data-testid="import-confirm-failed">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            {t("import.review.confirmFailed")}
          </p>
        ) : null}
        <ImportReviewActions>
          <Button variant="ghost" disabled={busy} onClick={() => void review.cancel()} data-testid="import-review-cancel">
            {t("import.review.cancel")}
          </Button>
          {pending.length > 0 ? (
            <Button className="bg-amber-400 text-amber-950 hover:bg-amber-300" disabled={busy} onClick={review.walkChecks} data-testid="import-review-walk">
              {t(`import.review.walk.${pluralForm(language, pending.length)}`, { n: pending.length })}
            </Button>
          ) : null}
          <Button disabled={!review.canConfirm} onClick={() => void review.confirm()} data-testid="import-review-confirm">
            {/* The lyrics words only when lyrics files are all that goes in; with nothing ticked it stays "Import 0 songs". */}
            {importing.length > 0 || keptLyrics.length === 0
              ? t(`import.review.confirm.${pluralForm(language, importing.length)}`, { n: importing.length })
              : t(`import.lyrics.confirm.${pluralForm(language, keptLyrics.length)}`, { n: keptLyrics.length })}
          </Button>
        </ImportReviewActions>
      </ImportReviewFooter>
      {framingCard && framingCover?.src ? (
        <ParrotCoverFrameDialog
          key={framingCard.key}
          labels={coverFrameLabels(t)}
          testId="import-frame"
          src={framingCover.src}
          size={framingCover.picture ? { width: framingCover.picture.width, height: framingCover.picture.height } : null}
          crop={framingCover.crop}
          onCancel={() => setFraming(null)}
          onUse={(crop) => {
            review.frameCover(framingCard, crop);
            setFraming(null);
          }}
        />
      ) : null}
      {quotaAsk ? (
        <StorageUpgradeDialog
          language={language}
          kind={importing.length === 1 ? "song" : "album"}
          items={quotaAsk.items}
          storage={quotaAsk.storage}
          pendingLocalBytes={quotaAsk.pendingLocalBytes}
          billingPeriod={quotaAsk.billingPeriod}
          onContinue={(ids, choice) => review.answerQuota(choice === "selection" ? new Set(ids) : "all")}
          onCancel={() => review.answerQuota(null)}
        />
      ) : null}
    </ImportReviewDialog>
  );
}

/**
 * "Wrong album? Search" (PAR-UP-05): the user types an artist and an album, our music library answers a few albums
 * with their covers, and Select puts the card's songs on the picked album. Above it, this import's other albums with
 * free tracks are one click away (PAR-UP-10); the fold starts open on a Check that has some.
 */
function AlbumSearch({
  t,
  language,
  label,
  artist: startArtist,
  album: startAlbum,
  here,
  startOpen,
  onChoose,
}: {
  t: Translate;
  language: ParrotLanguage;
  label: string;
  artist: string;
  album: string;
  here: ParrotImportHereAlbum[];
  startOpen: boolean;
  onChoose: (found: ParrotImportFoundAlbum) => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const { artist, setArtist, album, setAlbum, searching, answer, search, clear } = useParrotAlbumSearch(REVIEW_CALLS, { artist: startArtist, album: startAlbum });
  const choose = (found: ParrotImportFoundAlbum) => {
    onChoose(found);
    clear();
    setOpen(false);
  };

  return (
    <ImportReviewMatchSearch
      open={open}
      onOpenChange={setOpen}
      label={label}
      data-testid="import-match-search"
      controls={
        <>
          <Input
            value={artist}
            onChange={(event) => setArtist(event.target.value)}
            placeholder={t("import.review.artist")}
            aria-label={t("import.review.artist")}
            className="flex-1"
            onKeyDown={(event) => event.key === "Enter" && void search()}
            data-testid="import-match-search-artist"
          />
          <Input
            value={album}
            onChange={(event) => setAlbum(event.target.value)}
            placeholder={t("import.review.album")}
            aria-label={t("import.review.album")}
            className="flex-1"
            onKeyDown={(event) => event.key === "Enter" && void search()}
            data-testid="import-match-search-album"
          />
          <Button variant="secondary" onClick={() => void search()} disabled={searching} data-testid="import-match-search-submit">
            {searching ? <Spinner size="sm" /> : t("import.match.searchGo")}
          </Button>
          {answer ? (
            <Button variant="ghost" onClick={clear}>
              {t("import.match.searchClear")}
            </Button>
          ) : null}
        </>
      }
    >
      {here.length > 0 ? (
        <div className="mt-4 space-y-2" data-testid="import-match-here">
          <div className="text-xs font-medium uppercase tracking-[0.15em] text-muted-foreground">{t("import.match.here")}</div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {here.map(({ key, found, cover, have, total }) => (
              <ImportReviewMatchResult
                key={key}
                artworkShape="square"
                artwork={<FramedCover src={cover.src} crop={cover.crop} className="h-full w-full" />}
                title={found.album.title}
                meta={t(`import.match.incomplete.${pluralForm(language, total)}`, { have, total })}
                selectLabel={t("import.match.moveHere")}
                onSelect={() => {
                  console.info(`[import-review] move to ${JSON.stringify(key)}, already in this import (${have} of ${total} tracks)`);
                  choose({ album: found.album, cover: found.cover });
                }}
                data-testid="import-match-here-result"
                data-album={found.album.title}
              />
            ))}
          </div>
        </div>
      ) : null}
      {searching ? (
        <ImportReviewSearching className="mt-4" icon={<Spinner size="sm" />} title={t("manage.searching")} data-testid="import-match-search-searching" />
      ) : answer?.kind === "failed" ? (
        <p className="mt-4 text-sm text-amber-300" data-testid="import-match-search-failed">
          {t("import.match.searchFailed")}
        </p>
      ) : answer?.results.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground" data-testid="import-match-search-none">
          {t("import.match.searchNone")}
        </p>
      ) : answer ? (
        <div className="mt-4 grid grid-cols-2 gap-4 pb-2 md:grid-cols-4">
          {answer.results.map((found) => (
            <ImportReviewMatchResult
              key={parrotAlbumKey(found.album)}
              artworkShape="square"
              artwork={<FramedCover src={found.cover} crop={null} className="h-full w-full" />}
              title={found.album.title}
              meta={[found.album.artist.name, found.album.year].filter(Boolean).join(" · ")}
              selectLabel={t("import.match.select")}
              onSelect={() => choose(found)}
              data-testid="import-match-result"
            />
          ))}
        </div>
      ) : null}
    </ImportReviewMatchSearch>
  );
}
