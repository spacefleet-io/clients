// A kept cover as a picture on a phone screen: when it is there, and how it appears over what the app draws under it.
import React, { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet } from "react-native";
import { phoneCoverSource } from "./covers";

/** How long a cover that just arrived takes to fade in over the drawn picture. */
export const COVER_FADE_MS = 220;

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

type FadeInCoverProps = { uri: string; fade: boolean; /** Show it whole instead of cropping it to fill its frame. */ whole?: boolean; onError: () => void; onShown?: () => void; testID?: string };

/**
 * A cover over the drawing: transparent until its picture has loaded, then faded in (or shown at once, `fade` off).
 * `onShown` says the picture has loaded, so the shimmer under it can go. The fade runs from script, so React holds the
 * final opacity: a native fade can report it finished and leave the picture transparent (`mobile-artwork-image.tsx`).
 */
export const FadeInCover = ({ uri, fade, whole = false, onError, onShown, testID }: FadeInCoverProps) => {
  const opacity = useRef(new Animated.Value(fade ? 0 : 1)).current;
  return (
    <Animated.Image
      testID={testID}
      source={{ uri }}
      style={[StyleSheet.absoluteFill, { opacity }]}
      resizeMode={whole ? "contain" : "cover"}
      onLoad={() => {
        if (fade) Animated.timing(opacity, { toValue: 1, duration: COVER_FADE_MS, useNativeDriver: false }).start();
        onShown?.();
      }}
      onError={onError}
    />
  );
};
