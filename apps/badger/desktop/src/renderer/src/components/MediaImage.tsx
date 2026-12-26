import { memo } from "react";
import { useArtworkPlace } from "@space/shared/useArtworkPlace";
import { ArtworkImage } from "@space/ui/artwork-image";
import { artworkPlaceOnPage } from "@space/ui/artwork-place";
import { artworkQueue } from "@/lib/artworkQueue";
import { useMediaImageSource } from "@/lib/useMediaImage";
import type { ImageKind } from "@space/metadata-client";

type MediaImageProps = {
  path: string | null;
  /**
   * Whose picture it is (the title's, season's, episode's or person's id). A new `path` for the same owner keeps the
   * picture on screen until the new one is drawn (UX-WAIT-08); another owner starts over.
   */
  owner: string;
  alt: string;
  /** Which artwork the path names. Default: poster. A profile falls back to a person icon; a backdrop only fades in. */
  kind?: ImageKind;
  /** Classes of the tile box; the picture always covers it. */
  className?: string;
  /** Written under the icon when there is no picture (the title). Defaults to `alt`. */
  label?: string;
};

/** A library title's poster, still, face or backdrop from the user's own copy, with UX-WAIT-03's loading looks. */
function MediaImageInner({ path, owner, alt, kind = "poster", className, label = alt }: MediaImageProps) {
  // Before the read, so the queue knows where the tile stands when its download is asked for.
  const boxRef = useArtworkPlace(artworkQueue, kind === "backdrop" ? null : path, artworkPlaceOnPage);
  const source = useMediaImageSource(path, kind);
  return (
    <ArtworkImage
      key={owner}
      source={source}
      reference={path}
      alt={alt}
      className={className}
      label={kind === "profile" ? undefined : label || undefined}
      icon={kind === "profile" ? "person" : "film"}
      decorative={kind === "backdrop"}
      boxRef={boxRef}
    />
  );
}

export default memo(MediaImageInner);
