import React, { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef, type Ref } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Image,
  StyleSheet,
  Text,
  View,
  type ImageErrorEvent,
  type ImageResizeMode,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Film, UserRound } from "lucide-react-native";
import { ARTWORK_SPINNER_DELAY_MS, artworkLayers, type ArtworkSource } from "@space/shared/artworkImage";
import { useArtworkState } from "@space/shared/useArtworkState";
import { useMobileShellTheme } from "../theme";
import { useTvOnlyScale, useTvOnlyStyles } from "../tv/tvScale";

/** How long a loaded picture takes to fade in over the placeholder, on the native driver. */
export const MOBILE_ARTWORK_FADE_MS = 200;
/** When the cover over a loaded picture is taken off, whatever its fade did: the fade plus its start on the native side. */
export const MOBILE_ARTWORK_COVER_MS = MOBILE_ARTWORK_FADE_MS + 100;

// One reduced-motion subscription for every tile on screen (a grid holds hundreds), not one each. It starts at
// "reduced" until the OS answers, so no spinner turns before the setting is known.
let reduceMotion = true;
let reduceMotionWatched = false;
const reduceMotionListeners = new Set<() => void>();
const setReduceMotion = (enabled: boolean) => {
  if (enabled === reduceMotion) return;
  reduceMotion = enabled;
  for (const listener of reduceMotionListeners) listener();
};
const subscribeReduceMotion = (listener: () => void) => {
  if (!reduceMotionWatched) {
    reduceMotionWatched = true;
    AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion, () => setReduceMotion(false));
  }
  reduceMotionListeners.add(listener);
  return () => void reduceMotionListeners.delete(listener);
};
const readReduceMotion = () => reduceMotion;

export type MobileArtworkImageProps = {
  /** Where the picture stands, from the app's artwork hook. */
  source: ArtworkSource;
  /**
   * The picture reference `source` is about. When it changes, the picture on screen stays until the new one is drawn
   * (UX-WAIT-08), so key the tile by the title it belongs to.
   */
  reference?: string | null;
  /** The tile box (size, corners); the picture always fills it. */
  style?: StyleProp<ViewStyle>;
  resizeMode?: ImageResizeMode;
  /** Shown with the icon when there is no picture: the title, so the tile still says what it is. */
  label?: string;
  /** The fallback's icon: a film for posters and stills, a person for cast faces. */
  icon?: "film" | "person";
  /** A backdrop behind a page: only fades in, never shows a spinner or a fallback. */
  decorative?: boolean;
  /** Drawn instead of the icon and label when there is no picture (a cast face's initials). */
  fallback?: React.ReactNode;
  /** Also told when the picture `source` names fails to draw (the app's image-error log), not one it replaces. */
  onImageError?: (event: ImageErrorEvent) => void;
  testID?: string;
  /** The tile box, for the cover queue (`useArtworkPlace`). */
  boxRef?: Ref<ComponentRef<typeof View>>;
};

/**
 * The small loading mark centred on a picture's placeholder (UX-WAIT-03): the platform's own `ActivityIndicator`
 * (animated natively, no script per frame), a still ring under reduced motion. It appears only after
 * `ARTWORK_SPINNER_DELAY_MS`, so a picture already on the device never flashes it. Mount it while the picture is awaited.
 */
export const MobileArtworkSpinner = memo(function MobileArtworkSpinner() {
  const theme = useMobileShellTheme();
  const reduced = useSyncExternalStore(subscribeReduceMotion, readReduceMotion);
  const [due, setDue] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDue(true), ARTWORK_SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  const styles = useTvOnlyStyles(baseStyles);
  if (!due) return null;
  return (
    <View style={styles.center} pointerEvents="none" testID="artwork-spinner">
      {reduced ? (
        <View style={[styles.ring, { borderColor: theme.colors.textMuted }]} />
      ) : (
        <ActivityIndicator size="small" color={theme.colors.textMuted} />
      )}
    </View>
  );
});

/**
 * The placeholder's colour over a picture until it has loaded (`lifting`), then faded out: the picture fades in. The
 * picture itself always stands at full opacity. React Native can report a native opacity fade as finished and leave the
 * view at its first value (seen on tvOS: loaded posters left transparent), so the fade only ever runs on this cover,
 * and a timer takes it off (`onLifted`). A lost fade costs the effect, never the picture.
 */
const ArtworkCover = ({ color, lifting, onLifted }: { color: string; lifting: boolean; onLifted: () => void }) => {
  const opacity = useRef(new Animated.Value(1)).current;
  const reduced = useSyncExternalStore(subscribeReduceMotion, readReduceMotion);
  useEffect(() => {
    if (!lifting) return undefined;
    const fade = Animated.timing(opacity, { toValue: 0, duration: reduced ? 0 : MOBILE_ARTWORK_FADE_MS, useNativeDriver: true });
    fade.start();
    const timer = setTimeout(onLifted, reduced ? 0 : MOBILE_ARTWORK_COVER_MS);
    return () => {
      clearTimeout(timer);
      fade.stop();
    };
  }, [lifting, reduced, opacity, onLifted]);
  return <Animated.View style={[StyleSheet.absoluteFill, { opacity, backgroundColor: color }]} pointerEvents="none" testID="artwork-cover" />;
};

/** What stands in a tile whose picture will not come: the caller's own mark, else an icon with the title. */
const ArtworkFallback = ({ icon, label, fallback }: Pick<MobileArtworkImageProps, "icon" | "label" | "fallback">) => {
  const theme = useMobileShellTheme();
  const scale = useTvOnlyScale();
  const styles = useTvOnlyStyles(baseStyles);
  const Icon = icon === "person" ? UserRound : Film;
  return (
    <View style={[styles.center, styles.fallback]} pointerEvents="none" testID="artwork-fallback">
      {fallback ?? (
        <>
          <Icon size={24 * scale} color={theme.colors.textMuted} strokeWidth={1.75} />
          {label ? (
            <Text style={[styles.label, { color: theme.colors.textMuted, fontFamily: theme.font.family.sans }]} numberOfLines={3}>
              {label}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
};

/**
 * One poster, still or face of the phone and TV apps (UX-WAIT-03): `MobileArtworkSpinner` on the placeholder while the
 * picture comes, the picture faded in once drawn, and an icon with the title when there is none, it would not load, or
 * it took too long; never a plain dark box. The image view stays inaccessible: the card around it names the title.
 */
function MobileArtworkImageInner({
  source,
  reference,
  style,
  resizeMode = "cover",
  label,
  icon = "film",
  decorative = false,
  fallback,
  onImageError,
  testID = "artwork-image",
  boxRef,
}: MobileArtworkImageProps) {
  const theme = useMobileShellTheme();
  const { state, onLoad, onError } = useArtworkState(source, reference);
  const { phase } = state;
  const layers = artworkLayers(state);
  const wanted = source.kind === "url" ? source.url : null;
  // The cover fades in the first picture only: a replacement is already drawn when it takes the old one's place.
  const [uncovered, setUncovered] = useState(false);
  const onLifted = useCallback(() => setUncovered(true), []);
  useEffect(() => {
    if (phase !== "loaded") setUncovered(false);
  }, [phase]);

  return (
    <View ref={boxRef} style={[baseStyles.box, !decorative && { backgroundColor: theme.colors.surface }, style]} testID={testID} accessible={false}>
      {layers.map((url) => (
        <Image
          key={url}
          source={{ uri: url }}
          style={StyleSheet.absoluteFill}
          resizeMode={resizeMode}
          // Android decodes at the tile's size, not the file's: a grid of full-size posters would fill the memory.
          resizeMethod="resize"
          fadeDuration={0}
          accessible={false}
          onLoad={() => onLoad(url)}
          onError={(event: ImageErrorEvent) => {
            onError(url);
            if (url === wanted) onImageError?.(event);
          }}
        />
      ))}
      {layers.length > 0 && !(uncovered && phase === "loaded") ? (
        <ArtworkCover color={decorative ? theme.colors.bg : theme.colors.surface} lifting={phase === "loaded"} onLifted={onLifted} />
      ) : null}
      {phase === "loading" && !decorative ? <MobileArtworkSpinner /> : null}
      {phase === "failed" && !decorative ? <ArtworkFallback icon={icon} label={label} fallback={fallback} /> : null}
    </View>
  );
}

export const MobileArtworkImage = memo(MobileArtworkImageInner);

const baseStyles = StyleSheet.create({
  box: { overflow: "hidden" },
  center: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  fallback: { padding: 8, gap: 6 },
  ring: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, opacity: 0.6 },
  label: { fontSize: 12, fontWeight: "600", lineHeight: 16, textAlign: "center" },
});
