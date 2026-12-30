import { memo, type Ref } from "react";
import { BookOpen, Film, UserRound } from "lucide-react";
import { artworkLayers, type ArtworkSource } from "@space/shared/artworkImage";
import { useArtworkState } from "@space/shared/useArtworkState";
import { cn } from "./utils";

/**
 * The spinner fades in after `ARTWORK_SPINNER_DELAY_MS` (150 ms) so a picture already on the device never flashes it;
 * it turns on the compositor (a CSS transform, no script per frame) and stands still as a plain ring under reduced
 * motion. React 19 hoists and dedupes this sheet by `href`, so a grid of hundreds of tiles adds it once.
 */
const ARTWORK_CSS = `
@keyframes sf-artwork-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes sf-artwork-spin { to { transform: rotate(360deg); } }
.sf-artwork-spinner { animation: sf-artwork-in 200ms ease-out 150ms both; }
.sf-artwork-spinner > i { display: block; width: 20px; height: 20px; border-radius: 9999px; border: 2px solid currentColor; border-top-color: transparent; animation: sf-artwork-spin 900ms linear infinite; }
@media (prefers-reduced-motion: reduce) { .sf-artwork-spinner > i { animation: none; } }
`;

export type ArtworkImageProps = {
  /** Where the picture stands, from the app's artwork hook. */
  source: ArtworkSource;
  /**
   * The picture reference `source` is about. When it changes, the picture on screen stays until the new one is drawn
   * (UX-WAIT-08), so key the tile by the title it belongs to.
   */
  reference?: string | null;
  alt: string;
  /** Classes of the tile box (it fills its parent by default); the picture covers it unless `whole`. */
  className?: string;
  /** Show the picture whole inside the box, with the box's colour around it, instead of cropping it to fill the box. */
  whole?: boolean;
  /** Shown with the icon when there is no picture: the title, so the tile still says what it is. */
  label?: string;
  /** The fallback's icon: a film for posters and stills, a person for cast faces, a book for book covers. */
  icon?: keyof typeof ICONS;
  /** A backdrop or glow behind a page: only fades in, never shows a spinner or a fallback. */
  decorative?: boolean;
  testId?: string;
  /** The tile box, for the cover queue (`useArtworkPlace`). */
  boxRef?: Ref<HTMLSpanElement>;
};

/** The fallback's icon by kind of picture. */
const ICONS = { film: Film, person: UserRound, book: BookOpen };

/** Calls `done` once `img` can be painted: a replacement decoded late (`decoding="async"`) would leave a blank frame. */
const whenPaintable = (img: HTMLImageElement, done: () => void) => {
  if (typeof img.decode === "function") img.decode().then(done, done);
  else done();
};

/**
 * One poster, still or face of the web player and the desktop app (UX-WAIT-03): a small spinner on the placeholder
 * while the picture comes, the picture faded in once drawn, and an icon with the title when there is none, it would
 * not load, or it took too long; never a plain dark box. `data-artwork` names the look (`loading`, `loaded`, `failed`).
 */
function ArtworkImageInner({ source, reference, alt, className, whole = false, label, icon = "film", decorative = false, testId = "artwork-image", boxRef }: ArtworkImageProps) {
  const { state, onLoad, onError } = useArtworkState(source, reference);
  const { phase, shown } = state;
  const layers = artworkLayers(state);
  const Icon = ICONS[icon];
  return (
    <span
      ref={boxRef}
      className={cn("relative block h-full w-full overflow-hidden", !decorative && "bg-muted", className)}
      data-testid={testId}
      data-artwork={phase}
    >
      {layers.map((url) => (
        <img
          key={url}
          src={url}
          // One picture is read out while two are drawn: the one on top.
          alt={url === layers.at(-1) ? alt : ""}
          loading="lazy"
          decoding="async"
          onLoad={({ currentTarget }) => (shown ? whenPaintable(currentTarget, () => onLoad(url)) : onLoad(url))}
          onError={() => onError(url)}
          className={cn("absolute inset-0 h-full w-full transition-opacity duration-200", whole ? "object-contain" : "object-cover", shown ? "opacity-100" : "opacity-0")}
        />
      ))}
      {decorative ? null : (
        <>
          <style href="sf-artwork-image" precedence="default">
            {ARTWORK_CSS}
          </style>
          {phase === "loading" ? (
            <span className="sf-artwork-spinner absolute inset-0 flex items-center justify-center text-muted-foreground" aria-hidden data-testid="artwork-spinner">
              <i />
            </span>
          ) : null}
          {phase === "failed" ? (
            <span
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-hidden p-2 text-center text-muted-foreground"
              aria-hidden
              data-testid="artwork-fallback"
            >
              <Icon className="h-6 w-6 flex-none opacity-70" />
              {label ? <span className="line-clamp-3 text-xs font-medium leading-snug">{label}</span> : null}
            </span>
          ) : null}
        </>
      )}
    </span>
  );
}

export const ArtworkImage = memo(ArtworkImageInner);
