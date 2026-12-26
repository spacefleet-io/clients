import React, { useEffect, useRef } from "react";
import { Image, StyleSheet } from "react-native";
import { Image as SvgImage, type ImageProps as SvgImageProps } from "react-native-svg";
import { artworkLayers, type ArtworkState } from "@space/shared/artworkImage";

/**
 * How long after the system decoded a replacement the Svg gets to draw it before the old picture leaves. Only used where
 * the Svg itself says nothing, see `SvgArtworkPreload`.
 */
export const SVG_ARTWORK_SETTLE_MS = 300;

type SvgArtworkLayersProps = Omit<SvgImageProps, "href" | "onLoad" | "opacity"> & {
  state: ArtworkState;
  onLoad: (url: string) => void;
  opacity?: number;
};

/**
 * A title's picture inside an `Svg`, for the places that fade it with a mask (UX-WAIT-08). A replacement is drawn at
 * opacity 0 while the old picture stands, so two see-through pictures never add up, and takes its place in one step.
 */
export const SvgArtworkLayers = ({ state, onLoad, opacity = 1, ...image }: SvgArtworkLayersProps) => (
  <>
    {artworkLayers(state).map((url) => (
      <SvgImage key={url} {...image} href={{ uri: url }} opacity={state.shown !== null && url === state.next ? 0 : opacity} onLoad={() => onLoad(url)} />
    ))}
  </>
);

/**
 * Loads the picture `SvgArtworkLayers` is about to show, next to the `Svg` (never inside it). react-native-svg reports
 * no failure at all, and on Android no load either for a picture already in memory: without this, a replacement could
 * wait for ever.
 */
export const SvgArtworkPreload = ({ url, onLoad, onError }: { url: string; onLoad: (url: string) => void; onError: (url: string) => void }) => {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Image
      source={{ uri: url }}
      style={styles.preload}
      resizeMethod="resize"
      fadeDuration={0}
      accessible={false}
      onLoad={() => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => onLoad(url), SVG_ARTWORK_SETTLE_MS);
      }}
      onError={() => onError(url)}
      testID="svg-artwork-preload"
    />
  );
};

const styles = StyleSheet.create({ preload: { position: "absolute", width: 1, height: 1, opacity: 0 } });
