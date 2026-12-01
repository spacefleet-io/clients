/**
 * The library's Genres tab (PAR-LIB-07), shared by the desktop renderer and the web player: the family tiles with a
 * cover collage and an album count, and a genre's page with its breadcrumb, Play and Shuffle, its subgenres as chips,
 * then its albums and songs. The genre tree comes from `buildParrotGenreLibrary` (`@space/parrot-core`); the apps
 * draw the albums, the songs and the play buttons, so the page's lists stay the apps' own.
 */
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { PARROT_GENRE_COLLAGE, type ParrotGenrePage, type ParrotGenreTile } from "@space/parrot-core";
import { cn } from "../utils";
import { ParrotCover } from "./components";
import { ParrotTileGrid } from "./library";

export type ParrotGenreLabels = {
  /** The tab's word, the breadcrumb's first step ("Genres"). */
  genres: string;
  /** The tile and page name of the genres no family holds ("Other"). */
  other: string;
  /** The small green word over a genre page's title ("Genre"). */
  kicker: string;
  /** "12 albums". */
  albums: (count: number) => string;
  /** "12 albums · 140 songs". */
  detail: (albums: number, songs: number) => string;
  /** The subgenre chips' name for assistive tech ("Subgenres"). */
  subgenres: string;
  /** The page's list headings. */
  albumsHeading: string;
  songsHeading: string;
  /** Shown instead of the tiles when no album or song carries a genre. */
  empty: string;
};

/**
 * A genre's picture: four album covers in a 2×2 grid when it has four, else the first cover, else the drawn
 * picture of its name.
 */
export function ParrotGenreCollage({ seed, name, covers, className }: { seed: string; name: string; covers: readonly string[]; className?: string }) {
  if (covers.length >= PARROT_GENRE_COLLAGE) {
    return (
      <div
        className={cn("grid aspect-square grid-cols-2 grid-rows-2 overflow-hidden rounded-[calc(var(--radius)-2px)] shadow-[0_10px_30px_rgba(0,0,0,0.35)]", className)}
        data-testid="genre-collage"
        data-covers={PARROT_GENRE_COLLAGE}
      >
        {covers.slice(0, PARROT_GENRE_COLLAGE).map((src, i) => (
          <img key={`${i}:${src}`} src={src} alt="" draggable={false} className="h-full w-full object-cover" data-testid="genre-collage-cover" />
        ))}
      </div>
    );
  }
  return (
    <div className={className} data-testid="genre-collage" data-covers={covers.length > 0 ? 1 : 0}>
      <ParrotCover seed={seed} src={covers[0] ?? null} label={covers.length > 0 ? undefined : name} className="w-full" />
    </div>
  );
}

/** The Genres tab: one tile per family the library holds music of, in the fixed family order, Other last. */
export function ParrotGenreGallery({
  tiles,
  labels,
  coverSrc,
  onOpen,
}: {
  tiles: readonly ParrotGenreTile[];
  labels: ParrotGenreLabels;
  /** An album's cover address, or nothing when it has none. */
  coverSrc: (albumId: string) => string | null | undefined;
  onOpen: (id: string) => void;
}) {
  if (tiles.length === 0) {
    return (
      <p className="text-muted-foreground" data-testid="genres-empty">
        {labels.empty}
      </p>
    );
  }
  return (
    <ParrotTileGrid testId="library-genres">
      {tiles.map((tile) => {
        const name = tile.name ?? labels.other;
        const covers = tile.coverAlbumIds.map(coverSrc).filter((src): src is string => Boolean(src));
        return (
          <li key={tile.id} className="group relative">
            <button type="button" className="w-full text-left" onClick={() => onOpen(tile.id)} data-testid="library-genre" data-genre={tile.id}>
              <ParrotGenreCollage seed={`genre:${tile.id}`} name={name} covers={covers} className="w-full transition-transform duration-200 group-hover:-translate-y-0.5" />
              <p className="mt-2.5 truncate text-sm font-semibold" data-testid="genre-tile-name">
                {name}
              </p>
              <p className="truncate text-xs text-muted-foreground" data-testid="library-genre-count">
                {labels.albums(tile.albumIds.length)}
              </p>
            </button>
          </li>
        );
      })}
    </ParrotTileGrid>
  );
}

/**
 * A genre's page: the breadcrumb (Genres › Rock › Alternative rock, each step but the last opens its page), the
 * collage, name and counts with the app's Play and Shuffle, the direct subgenres the library holds as chips (A–Z),
 * then the app's album tiles and song list.
 */
export function ParrotGenrePageView({
  page,
  labels,
  coverSrc,
  onOpen,
  actions,
  albums,
  songs,
}: {
  page: ParrotGenrePage;
  labels: ParrotGenreLabels;
  coverSrc: (albumId: string) => string | null | undefined;
  /** Opens the page at a path; the empty path is the gallery. */
  onOpen: (path: string[]) => void;
  /** Play and Shuffle. */
  actions: ReactNode;
  albums: ReactNode;
  songs: ReactNode;
}) {
  const name = page.name ?? labels.other;
  const covers = page.albumIds
    .map(coverSrc)
    .filter((src): src is string => Boolean(src))
    .slice(0, PARROT_GENRE_COLLAGE);
  const crumbs: Array<{ label: string; path: string[] }> = [
    { label: labels.genres, path: [] },
    ...page.crumbs.map((crumb, i) => ({ label: crumb ?? labels.other, path: page.path.slice(0, i + 1) })),
  ];
  return (
    <section data-testid="genre-page" data-genre={page.id}>
      <nav aria-label={labels.genres} className="mb-4 flex flex-wrap items-center gap-1 text-sm text-muted-foreground" data-testid="genre-breadcrumb">
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1;
          return (
            <span key={crumb.path.join("/") || "*"} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              {last ? (
                <span className="font-semibold text-foreground" aria-current="page" data-testid="genre-crumb-current">
                  {crumb.label}
                </span>
              ) : (
                <button type="button" className="rounded hover:text-foreground hover:underline" onClick={() => onOpen(crumb.path)} data-testid="genre-crumb">
                  {crumb.label}
                </button>
              )}
            </span>
          );
        })}
      </nav>
      <div className="mb-6 flex flex-wrap items-end gap-8">
        <ParrotGenreCollage seed={`genre:${page.id}`} name={name} covers={covers} className="w-56 shadow-2xl shadow-black/50" />
        <div className="min-w-0 space-y-3">
          <p className="text-xs font-black uppercase tracking-[0.12em] text-primary">{labels.kicker}</p>
          <h1 className="font-['Space_Grotesk'] text-4xl font-bold tracking-tight md:text-5xl" data-testid="genre-title">
            {name}
          </h1>
          <p className="text-sm text-muted-foreground" data-testid="genre-detail">
            {labels.detail(page.albumIds.length, page.songIds.length)}
          </p>
          {actions}
        </div>
      </div>
      {page.chips.length > 0 && (
        <nav aria-label={labels.subgenres} className="mb-8 flex flex-wrap gap-2" data-testid="genre-chips">
          {page.chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => onOpen([...page.path, chip.id])}
              className="h-8 rounded-full border border-border bg-secondary/60 px-4 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
              data-testid="genre-chip"
              data-genre={chip.id}
            >
              {chip.name ?? labels.other}
            </button>
          ))}
        </nav>
      )}
      {page.albumIds.length > 0 && (
        <section className="mb-8" data-testid="genre-albums">
          <h2 className="mb-3 text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">{labels.albumsHeading}</h2>
          {albums}
        </section>
      )}
      {page.songIds.length > 0 && (
        <section data-testid="genre-songs">
          <h2 className="mb-3 text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">{labels.songsHeading}</h2>
          {songs}
        </section>
      )}
    </section>
  );
}
