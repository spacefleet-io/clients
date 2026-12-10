/**
 * Keeps Android's edge "back" gesture off a view while it is mounted (UX-NOTICE-04): with gesture navigation a swipe
 * that starts at the screen's edge goes back, so a control on the edge could only be tapped, never dragged. The native
 * side (EdgeGestureModule.kt) excludes the view's box from the system gesture; iOS has no system gesture on the right
 * edge, so nothing happens there.
 */
import { useEffect, type RefObject } from "react";
import { findNodeHandle, NativeModules, Platform } from "react-native";

type EdgeGestureExclusion = { reserve(tag: number): void; release(tag: number): void };

let warned = false;

/** Excludes the view behind `ref` from the system edge gesture until it unmounts. `name` tags the logs. */
export const useEdgeGestureExclusion = (ref: RefObject<unknown>, name: string) => {
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const native = NativeModules.EdgeGestureExclusion as EdgeGestureExclusion | undefined;
    if (!native) {
      if (!warned) console.warn("edge.gesture.missing", JSON.stringify({ name }));
      warned = true;
      return;
    }
    const tag = findNodeHandle(ref.current as Parameters<typeof findNodeHandle>[0]);
    if (tag == null) {
      console.info("edge.gesture.no-view", JSON.stringify({ name }));
      return;
    }
    console.info("edge.gesture.reserve", JSON.stringify({ name, tag }));
    native.reserve(tag);
    return () => {
      console.info("edge.gesture.release", JSON.stringify({ name, tag }));
      native.release(tag);
    };
  }, [ref, name]);
};
