import React, { useCallback, type ComponentRef } from "react";
import { Dimensions, type ImageErrorEvent, type StyleProp, type View, type ViewStyle } from "react-native";
import type { ArtworkKind } from "@space/library-db-definition/artworkCopy";
import { MobileArtworkImage } from "@space/mobile-shell/artwork-image";
import { artworkPlaceIn } from "@space/shared/artworkQueue";
import { useArtworkPlace } from "@space/shared/useArtworkPlace";
import { artworkQueue } from "../lib/artworkQueue";
import { reportArtworkDrawFailed } from "../lib/artworkReread";
import { useMediaImageSource } from "../lib/useMediaImage";

type MediaArtworkProps = {
  path: string | null;
  kind: ArtworkKind;
  /** The tile box (size, corners); the picture always fills it. */
  style?: StyleProp<ViewStyle>;
  /** Written under the icon when there is no picture (the title). A face shows the person icon alone. */
  label?: string;
  /** Drawn instead of the icon when there is no picture (a cast face's initials). */
  fallback?: React.ReactNode;
  onImageError?: (event: ImageErrorEvent) => void;
  testID?: string;
};

/** Where a tile stands in the window right now. A sideways row spans the window, so its sides are the window's. */
const artworkPlaceInWindow = (box: ComponentRef<typeof View> | null) => artworkPlaceIn(box?.getBoundingClientRect?.(), Dimensions.get("window"));

/**
 * A library title's poster, still or cast face from the user's own copy (`useMediaImageSource`, META-ART-01/02) with
 * UX-WAIT-03's looks: a small spinner while it comes, the picture faded in, an icon with the title when there is none.
 */
export const MediaArtwork = ({ path, kind, style, label, fallback, onImageError, testID }: MediaArtworkProps) => {
  // Before the read, so the queue knows where the tile stands when its download is asked for.
  const boxRef = useArtworkPlace(artworkQueue, kind === "backdrop" ? null : path, artworkPlaceInWindow);
  const source = useMediaImageSource(path, kind);
  const drawFailed = useCallback(
    (event: ImageErrorEvent) => {
      reportArtworkDrawFailed(path);
      onImageError?.(event);
    },
    [onImageError, path],
  );
  return (
    <MobileArtworkImage
      key={path ?? ""}
      source={source}
      style={style}
      label={kind === "profile" ? undefined : label}
      icon={kind === "profile" ? "person" : "film"}
      decorative={kind === "backdrop"}
      fallback={fallback}
      onImageError={drawFailed}
      testID={testID}
      boxRef={boxRef}
    />
  );
};
