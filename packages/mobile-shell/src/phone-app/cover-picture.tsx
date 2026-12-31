// A kept cover as a picture on a phone screen: when it is there, and how it appears over what the app draws under it.
import React, { useEffect, useRef, useState, type ComponentRef } from "react";
import { Animated, Dimensions, StyleSheet, type View } from "react-native";
import { artworkPlaceIn } from "@space/shared/artworkQueue";
import { type PictureSize, showsWhole } from "@space/shared/pictureFit";
import { FRONT_PLACE, phoneCoverSource } from "./covers";

/** How long a cover that just arrived takes to fade in over the drawn picture. */
export const COVER_FADE_MS = 220;

/**
 * The cover stored under `objectKey` as it becomes available: `uri` null while it downloads (or when there is none),
 * `pending` while it downloads, `fade` when it arrived after this picture was first drawn; a cover already kept shows
 * at once, without fading. `retry()` answers a picture that would not load: once per cover it deletes the kept file
 * and fetches it again (pending meanwhile) and answers true; after that it answers false and the drawing stays.
 * A picture in a list puts `box` on its view: covers download in the order they stand on the screen (UX-WAIT-07).
 * Without it the cover goes before every list's.
 */
export const useCoverUri = (objectKey: string | null | undefined) => {
  const source = phoneCoverSource();
  const kept = source?.kept(objectKey) ?? null;
  const box = useRef<ComponentRef<typeof View> | null>(null);
  const [arrived, setArrived] = useState<{ key: string; uri: string | null } | null>(null);
  const [again, setAgain] = useState<{ key: string; uri: string | null; done: boolean } | null>(null);
  useEffect(() => {
    if (!objectKey || !source || kept) return;
    let live = true;
    const { uri, leave } = source.ask(objectKey, () =>
      box.current ? artworkPlaceIn(box.current.getBoundingClientRect(), Dimensions.get("window")) : FRONT_PLACE
    );
    void uri.then((address) => {
      if (live) setArrived({ key: objectKey, uri: address });
    });
    return () => {
      live = false;
      leave();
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
  if (retried) return { uri: retried.uri, fade: true, pending: !retried.done, retry, box };
  const late = arrived && arrived.key === objectKey ? arrived : null;
  return { uri: late ? late.uri : kept, fade: !!late, pending: Boolean(objectKey && source && !kept && !late), retry, box };
};

type FadeInCoverProps = {
  uri: string;
  fade: boolean;
  /** The size it is drawn at: a picture that filling it would cut too much is shown whole. Without it, it always fills. */
  frame?: PictureSize;
  onError: () => void;
  onShown?: () => void;
  testID?: string;
};

/** Where a picture stands whole in the middle of `frame`. The picture view keeps its way of filling: changing that loads it again. */
const wholeIn = (picture: PictureSize, frame: PictureSize) => {
  const scale = Math.min(frame.width / picture.width, frame.height / picture.height);
  const width = (100 * picture.width * scale) / frame.width;
  const height = (100 * picture.height * scale) / frame.height;
  return { position: "absolute", left: `${(100 - width) / 2}%`, top: `${(100 - height) / 2}%`, width: `${width}%`, height: `${height}%` } as const;
};

/**
 * A cover over the drawing: transparent until its picture has loaded, then faded in (or shown at once, `fade` off).
 * With a `frame`, a kept cover too waits for its load, which tells how the picture stands in it.
 * `onShown` says the picture has loaded, so the shimmer under it can go. The fade runs from script, so React holds the
 * final opacity: a native fade can report it finished and leave the picture transparent (`mobile-artwork-image.tsx`).
 */
export const FadeInCover = ({ uri, fade, frame, onError, onShown, testID }: FadeInCoverProps) => {
  const opacity = useRef(new Animated.Value(fade ? 0 : 1)).current;
  const [picture, setPicture] = useState<PictureSize | null>(null);
  return (
    <Animated.Image
      testID={testID}
      source={{ uri }}
      style={[picture && frame && showsWhole(picture, frame) ? wholeIn(picture, frame) : StyleSheet.absoluteFill, { opacity: frame && !picture ? 0 : opacity }]}
      resizeMode="cover"
      onLoad={(event) => {
        if (frame) setPicture(event.nativeEvent.source);
        if (fade) Animated.timing(opacity, { toValue: 1, duration: COVER_FADE_MS, useNativeDriver: false }).start();
        onShown?.();
      }}
      onError={onError}
    />
  );
};
