import { useCallback, useState } from "react";
import { StyleSheet } from "react-native";
import Svg, { Defs, LinearGradient, Mask, Rect, Stop } from "react-native-svg";
import { MobileArtworkSpinner } from "@space/mobile-shell/artwork-image";
import { artworkAwaitsSource, artworkLayers } from "@space/shared/artworkImage";
import { useArtworkState } from "@space/shared/useArtworkState";
import { reportArtworkDrawFailed } from "../lib/artworkReread";
import { HERO_FADE_STOPS, heroArtwork } from "../lib/phoneDetails";
import { SVG_IMAGE_MASK_BOX } from "../lib/svgImageMask";
import { useMediaImageSource } from "../lib/useMediaImage";
import { theme } from "../theme/theme";
import { SvgArtworkLayers, SvgArtworkPreload } from "./SvgArtwork";

/**
 * The title page hero's artwork (UX-PHONE-04): the picture edge to edge, fading out at the bottom into the sky, or a plain
 * surface fading the same way while the title has no picture, with a small spinner while it is on its way (UX-WAIT-03).
 * Key it by the title: a new picture of the same title takes the old one's place once drawn (UX-WAIT-08).
 */
export const DetailsHeroArt = ({ posterPath, backdropPath }: { posterPath: string | null; backdropPath: string | null }) => {
  const poster = useMediaImageSource(posterPath, "poster");
  const backdrop = useMediaImageSource(backdropPath, "backdrop");
  const [posterDrawn, setPosterDrawn] = useState(false);
  const { path, source } = heroArtwork({ path: posterPath, source: poster }, { path: backdropPath, source: backdrop }, posterDrawn);
  const { state, onLoad, onError } = useArtworkState(source, path);
  const posterUrl = poster.kind === "url" ? poster.url : null;
  const drawn = useCallback(
    (url: string) => {
      if (url === posterUrl) setPosterDrawn(true);
      onLoad(url);
    },
    [onLoad, posterUrl],
  );
  const failed = useCallback(
    (url: string) => {
      onError(url);
      reportArtworkDrawFailed(path);
    },
    [onError, path],
  );
  return (
    <>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <LinearGradient id="heroFade" x1="0" y1="0" x2="0" y2="1">
            {HERO_FADE_STOPS.map((stop) => (
              <Stop key={stop.offset} offset={stop.offset} stopColor="#fff" stopOpacity={stop.opacity} />
            ))}
          </LinearGradient>
          <Mask id="heroMask" {...SVG_IMAGE_MASK_BOX}>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroFade)" />
          </Mask>
        </Defs>
        {artworkLayers(state).length > 0 ? (
          <SvgArtworkLayers
            state={state}
            onLoad={drawn}
            testID="details-poster"
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="xMidYMid slice"
            mask="url(#heroMask)"
          />
        ) : (
          <Rect x="0" y="0" width="100%" height="100%" fill={theme.colors.surface} mask="url(#heroMask)" />
        )}
      </Svg>
      {state.next ? <SvgArtworkPreload key={state.next} url={state.next} onLoad={drawn} onError={failed} /> : null}
      {artworkAwaitsSource(state) ? <MobileArtworkSpinner /> : null}
    </>
  );
};
