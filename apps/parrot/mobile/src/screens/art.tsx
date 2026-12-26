// Parrot's drawn album art and waveform seek bar on the phone (PAR-LOOK-01): the same pictures as the desktop app and
// the web player, from the same data (`@space/parrot-core/art`), drawn with plain views. The drawn
// picture means "no cover": while a cover is on its way (downloading, its picture loading, or the automatic cover pass
// still to ask for it) a plain shimmer shows instead, so loading never looks like none (PAR-META-20).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Image, Pressable, StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { parrotCoverArt, parrotWaveBars } from "@space/parrot-core/art";
import { SEEK_SETTLE_MS, SeekScrub, seekFractionAt } from "@space/parrot-core/seekScrub";
import { albumCoversWaiting, artistPicturesWaiting } from "../lib/picturesWaiting";
import { phoneCoverFace, phoneCoverSource } from "../lib/covers";
import { MobileSkeletonPulse } from "@space/mobile-shell/components";
import { useTvOnlyScale } from "@space/mobile-shell/tv/tvScale";
import { colors, spacing } from "../theme";

/** How long a cover that just arrived takes to fade in over the drawn picture. */
export const COVER_FADE_MS = 220;

/** How thick the green ring of the playing album is; the TV passes it at its own size through `style`. */
export const PARROT_ART_RING = 2;

type ArtProps = {
  /** The album id: the same album always gets the same picture. */
  seed: string;
  size: number;
  radius?: number;
  /** Written on the drawn picture's bottom-left, as on a record sleeve; a real cover covers it once it has loaded. */
  label?: string;
  /** Rings the picture in green, as on the album that is playing. */
  playing?: boolean;
  style?: StyleProp<ViewStyle>;
  /**
   * The key of the album's cover to show (PAR-META-04): the small copy in tiles and lists, the large one on the album
   * page and the player. Fetched by this picture alone; the drawing shows until it is there, or when it fails.
   */
  coverKey?: string | null;
  /** A cover already kept on the phone shown at once under `coverKey` while that one loads (the small copy). */
  previewKey?: string | null;
  /**
   * Only the gradient, without the motif: for a picture stretched to a shape that is not square (the artist page's
   * hero), where the motif's circle would stretch into an oval.
   */
  plain?: boolean;
};

/**
 * The cover stored under `objectKey` as it becomes available: `uri` null while it downloads (or when there is none),
 * `pending` while it downloads, `fade` when it arrived after this picture was first drawn; a cover already kept shows
 * at once, without fading. `retry()` answers a picture that would not load: once per cover it deletes the kept file
 * and fetches it again (pending meanwhile) and answers true; after that it answers false and the drawing stays.
 */
export const useCoverUri = (objectKey: string | null | undefined) => {
  const source = phoneCoverSource();
  const kept = source?.kept(objectKey) ?? null;
  const [arrived, setArrived] = useState<{ key: string; uri: string | null } | null>(null);
  const [again, setAgain] = useState<{ key: string; uri: string | null; done: boolean } | null>(null);
  useEffect(() => {
    if (!objectKey || !source || kept) return;
    let live = true;
    void source.uriFor(objectKey).then((uri) => {
      if (live) setArrived({ key: objectKey, uri });
    });
    return () => {
      live = false;
    };
  }, [objectKey, source, kept]);
  const retried = again && again.key === objectKey ? again : null;
  const retry = () => {
    if (!objectKey || !source || retried) return false;
    setAgain({ key: objectKey, uri: null, done: false });
    // The same file under a new address, so the picture view loads it afresh instead of reusing the failed one.
    void source.refetch(objectKey).then((uri) => setAgain({ key: objectKey, uri: uri && `${uri}?retry=1`, done: true }));
    return true;
  };
  if (retried) return { uri: retried.uri, fade: true, pending: !retried.done, retry };
  const late = arrived && arrived.key === objectKey ? arrived : null;
  return { uri: late ? late.uri : kept, fade: !!late, pending: Boolean(objectKey && source && !kept && !late), retry };
};

/**
 * A cover over the drawing: transparent until its picture has loaded, then faded in (or shown at once, `fade` off).
 * `onShown` says the picture has loaded, so the shimmer under it can go. The fade runs from script, so React holds the
 * final opacity: a native fade can report it finished and leave the picture transparent (`mobile-artwork-image.tsx`).
 */
export const FadeInCover = ({ uri, fade, onError, onShown }: { uri: string; fade: boolean; onError: () => void; onShown?: () => void }) => {
  const opacity = useRef(new Animated.Value(fade ? 0 : 1)).current;
  return (
    <Animated.Image
      testID="parrot-art-image"
      source={{ uri }}
      style={[StyleSheet.absoluteFill, { opacity }]}
      resizeMode="cover"
      onLoad={() => {
        if (fade) Animated.timing(opacity, { toValue: 1, duration: COVER_FADE_MS, useNativeDriver: false }).start();
        onShown?.();
      }}
      onError={onError}
    />
  );
};

// The picture is laid out on a 100-unit square, as the desktop's SVG; `k` turns units into points.
type MotifProps = { light: string; k: number };

/** A filled or ringed circle centred on (`cx`, `cy`) of radius `r` units; a ring's `stroke` is centred on that radius, as in SVG. */
const Disc = ({ cx, cy, r, k, color, opacity, stroke }: { cx: number; cy: number; r: number; k: number; color: string; opacity: number; stroke?: number }) => {
  const outer = stroke ? r + stroke / 2 : r;
  return (
    <View
      style={{
        position: "absolute",
        left: (cx - outer) * k,
        top: (cy - outer) * k,
        width: 2 * outer * k,
        height: 2 * outer * k,
        borderRadius: outer * k,
        opacity,
        ...(stroke ? { borderWidth: stroke * k, borderColor: color } : { backgroundColor: color }),
      }}
    />
  );
};

// The stripes are 7 by 160 units, from y -20, turned 45° about their top-left x at y 50; a view turns about its own
// centre, so each sits where that turn puts its centre: 3.5 by 10 units from the pivot, turned.
const STRIPE_SHIFT_X = (3.5 - 10) * Math.SQRT1_2;
const STRIPE_SHIFT_Y = (3.5 + 10) * Math.SQRT1_2;

const Motif = ({ motif, light, k }: MotifProps & { motif: string }) => {
  switch (motif) {
    case "sun":
      return <Disc cx={71} cy={33} r={19} k={k} color={light} opacity={0.85} />;
    case "stripes":
      return (
        <>
          {[-60, -44, -28, -12, 4, 20, 36, 52, 68, 84].map((x) => (
            <View
              key={x}
              style={{
                position: "absolute",
                left: (x + STRIPE_SHIFT_X - 3.5) * k,
                top: (50 + STRIPE_SHIFT_Y - 80) * k,
                width: 7 * k,
                height: 160 * k,
                backgroundColor: "#ffffff",
                opacity: 0.09,
                transform: [{ rotate: "45deg" }],
              }}
            />
          ))}
        </>
      );
    case "rings":
      return (
        <>
          <Disc cx={23} cy={83} r={35} stroke={2} k={k} color={light} opacity={0.35} />
          <Disc cx={23} cy={83} r={23} stroke={2} k={k} color={light} opacity={0.35} />
        </>
      );
    default:
      return (
        <>
          <Disc cx={50} cy={56} r={16} k={k} color={light} opacity={0.8} />
          <View style={{ position: "absolute", left: 0, top: 60 * k, width: 100 * k, height: 40 * k, backgroundColor: "#000000", opacity: 0.38 }} />
        </>
      );
  }
};

/**
 * The album's drawn picture (PAR-LOOK-01): its gradient and motif as plain views, which the phone's GPU draws as they
 * are. A drawing made with react-native-svg is first painted into a picture of its own on the screen's thread, and a
 * list flung through 100,000 songs paints dozens of them in one frame (PAR-PERF-01).
 */
export const DrawnCover = ({ seed, size, plain }: { seed: string; size: number; plain: boolean }) => {
  const art = useMemo(() => parrotCoverArt(seed), [seed]);
  return (
    <View testID="parrot-art-drawing" style={[StyleSheet.absoluteFill, { experimental_backgroundImage: `linear-gradient(to bottom right, ${art.from}, ${art.to})` }]}>
      {plain ? null : <Motif motif={art.motif} light={art.light} k={size / 100} />}
    </View>
  );
};

/**
 * The album's drawn picture (PAR-LOOK-01) with its own cover over it once that one is there (PAR-META-04). While the
 * cover is on its way, a shimmer stands in for the drawing (PAR-META-20): the cover downloading, its picture not loaded
 * yet, or (no cover yet) the automatic cover pass (album `seed`) or photo pass (artist `seed`) still to ask.
 */
export const ParrotArt = ({ seed, size, radius = 12, label, playing = false, style, coverKey, previewKey, plain = false }: ArtProps) => {
  const cover = useCoverUri(coverKey);
  const preview = phoneCoverSource()?.kept(previewKey && previewKey !== coverKey ? previewKey : null) ?? null;
  // The URI that failed to load again after one fresh fetch (`cover.retry`): it leaves the drawn picture.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  // The URI whose picture has loaded: the shimmer under it goes.
  const [shownUri, setShownUri] = useState<string | null>(null);
  // `seed` is the album's id for a cover and the artist's for a photo: either pass may still have it to ask.
  const [passWaiting, setPassWaiting] = useState(albumCoversWaiting.has(seed) || artistPicturesWaiting.has(seed));
  useEffect(() => {
    const read = () => setPassWaiting(albumCoversWaiting.has(seed) || artistPicturesWaiting.has(seed));
    read();
    const offAlbums = albumCoversWaiting.onChange(read);
    const offArtists = artistPicturesWaiting.onChange(read);
    return () => {
      offAlbums();
      offArtists();
    };
  }, [seed]);
  const image = phoneCoverFace(cover.uri, failedUri);
  const shimmer = !preview && (cover.pending || (image !== null && shownUri !== image) || (!coverKey && passWaiting));
  return (
    <View
      testID="parrot-art"
      accessibilityState={{ busy: shimmer }}
      style={[{ width: size, height: size, borderRadius: radius }, styles.art, playing && styles.playing, style]}
    >
      {shimmer ? (
        <MobileSkeletonPulse testID="parrot-art-shimmer" style={StyleSheet.absoluteFill} />
      ) : (
        <>
          <DrawnCover seed={seed} size={size} plain={plain} />
          {label ? (
            <Text style={[styles.label, { fontSize: Math.max(9, Math.round(size / 14)) }]} numberOfLines={1}>
              {label}
            </Text>
          ) : null}
        </>
      )}
      {preview ? <Image testID="parrot-art-preview" source={{ uri: preview }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {image ? (
        <FadeInCover key={image} uri={image} fade={cover.fade} onShown={() => setShownUri(image)} onError={() => cover.retry() || setFailedUri(image)} />
      ) : null}
    </View>
  );
};

type WaveProps = {
  /** The song id: the same song always draws the same wave. */
  seed: string;
  /** Played share, 0 to 1. */
  progress: number;
  /** Asked once when a press on the wave is let go (PAR-PLAY-13). */
  onSeek: (fraction: number) => void;
  /** The drag state, when the screen shows the time the wave points at (`useWaveSeekScrub`); else the wave keeps its own. */
  scrub?: SeekScrub;
  accessibilityLabel: string;
  accessibilityValue: { min: number; max: number; now: number };
  onStep: (direction: 1 | -1) => void;
  bars?: number;
  height?: number;
};

/**
 * The press-and-drag state of the phone's seek wave (PAR-PLAY-13), the same `SeekScrub` the desktop and web player
 * bars use. A screen that shows the time the wave points at keeps it and passes it to `WaveSeek` as `scrub`.
 */
export const useWaveSeekScrub = (onSeek?: (fraction: number) => void): SeekScrub => {
  const [, setTick] = useState(0);
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;
  const [scrub] = useState(
    () =>
      new SeekScrub({
        onSeek: (fraction) => {
          console.info("[parrot-seek] seek", JSON.stringify({ fraction, wired: Boolean(onSeekRef.current) }));
          onSeekRef.current?.(fraction);
        },
        onChange: () => setTick((n) => n + 1),
        log: (event, detail) => console.info(`[parrot-seek] ${event}`, JSON.stringify(detail)),
      })
  );
  // A release the player never reaches lets go of the wave once the wait is over.
  const settling = scrub.settling;
  useEffect(() => {
    if (settling === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), SEEK_SETTLE_MS + 50);
    return () => clearTimeout(timer);
  }, [settling]);
  return scrub;
};

/** The bars of a song's wave (PAR-LOOK-01): the shared `parrotWaveBars` shape, green up to the played share. The TV draws them at its own size. */
export const WaveBars = ({ seed, progress, bars, height }: { seed: string; progress: number; bars: number; height: number }) => {
  const heights = useMemo(() => parrotWaveBars(seed, bars), [seed, bars]);
  const played = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const scale = useTvOnlyScale();
  return <>{heights.map((h, i) => (
    <View
      key={i}
      pointerEvents="none"
      style={[styles.waveBar, { height: Math.max(3 * scale, h * height), borderRadius: 2 * scale, backgroundColor: (i + 0.5) / heights.length <= played ? colors.accent : colors.surfaceRaised }]}
    />
  ))}</>;
};

/**
 * The waveform seek bar (PAR-LOOK-01): green up to the playing point. Press and drag to move through the song: the
 * green part follows the finger, even off the wave, and the song plays from where the finger lifts (PAR-PLAY-13);
 * a tap seeks to the tapped spot; swipe up/down with TalkBack to step.
 */
export const WaveSeek = ({ seed, progress, onSeek, scrub: given, accessibilityLabel, accessibilityValue, onStep, bars = 56, height = 44 }: WaveProps) => {
  const [width, setWidth] = useState(0);
  const own = useWaveSeekScrub(onSeek);
  const scrub = given ?? own;
  // A new song or the wave going away mid-drag (no release or terminate will reach it): drop the drag without seeking.
  useEffect(() => () => scrub.reset("song changed or seek wave gone"), [scrub, seed]);
  // The wave's left edge on the screen, so moves off the wave (where locationX is relative to another view) still count.
  const left = useRef(0);
  const fractionAt = (pageX: number) => seekFractionAt(pageX - left.current, width);
  return (
    <View
      testID="player-wave-seek"
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={accessibilityValue}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        scrub.forget();
        onStep(event.nativeEvent.actionName === "increment" ? 1 : -1);
      }}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => width > 0}
      onMoveShouldSetResponder={() => width > 0}
      // Held: a scroll or a sheet drag around the wave does not take the finger away mid-drag.
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => {
        const { locationX, pageX } = event.nativeEvent;
        left.current = pageX - locationX;
        const fraction = seekFractionAt(locationX, width);
        if (fraction !== null) scrub.press(fraction);
      }}
      onResponderMove={(event) => {
        const fraction = fractionAt(event.nativeEvent.pageX);
        if (fraction !== null) scrub.move(fraction);
      }}
      onResponderRelease={(event) => void scrub.release(fractionAt(event.nativeEvent.pageX))}
      onResponderTerminate={() => void scrub.cancel("responder-terminate")}
      style={[styles.wave, { height }]}
    >
      <WaveBars seed={seed} progress={scrub.shown(progress)} bars={bars} height={height} />
    </View>
  );
};

/** Home's "Jump back in" wave (PAR-HOME-01): the song to resume and how far it got, drawn faint like the demo's card. */
export const HomeWave = ({ seed, progress, bars = 36, height = 30 }: { seed: string; progress: number; bars?: number; height?: number }) => (
  <View testID="home-jump-wave" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.wave, styles.homeWave, { height }]}>
    <WaveBars seed={seed} progress={progress} bars={bars} height={height} />
  </View>
);

const styles = StyleSheet.create({
  art: { overflow: "hidden", backgroundColor: colors.surface },
  playing: { borderWidth: PARROT_ART_RING, borderColor: colors.accent },
  label: { position: "absolute", left: "9%", right: "9%", bottom: "7%", color: "#ffffff", fontWeight: "700" },
  wave: { flexDirection: "row", alignItems: "center", gap: 2 },
  homeWave: { opacity: 0.5, marginTop: spacing.sm },
  waveBar: { flex: 1 },
});
