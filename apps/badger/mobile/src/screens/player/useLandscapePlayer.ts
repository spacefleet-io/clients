import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, useWindowDimensions } from "react-native";
import { MpvControl } from "@space/mobile-mpv-playback";
import { IS_TV } from "../../tv/lib/tvRuntime";

/** The window reports its upright size when the turn starts; iOS animates the turn for about 0.3 s after that. */
const TURN_ANIMATION_MS = 400;
/** The player still closes when iOS never reports the turn. */
const TURN_LIMIT_MS = 1000;

/**
 * Landscape full screen for the lifetime of the player (UX-ORIENT-01), and the way out of it.
 *
 * On the iPhone the returned close turns the app upright first and calls `leave` once the turn is over: removing the
 * player during the turn made iOS turn back, and the library lay sideways over half a black screen (#8116). Elsewhere,
 * and with the app in the background (iOS turns nothing there), it leaves at once and the unmount gives landscape back.
 */
export function useLandscapePlayer(leave: () => void): () => void {
  const { width, height } = useWindowDimensions();
  const upright = width < height;
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const landscapeHeld = useRef(false);

  // Once per player: the native side counts the players that hold landscape.
  const releaseLandscape = useCallback(() => {
    if (!landscapeHeld.current) return;
    landscapeHeld.current = false;
    void MpvControl.setImmersiveLandscape(false).catch(() => undefined);
  }, []);

  useEffect(() => {
    landscapeHeld.current = true;
    void MpvControl.setImmersiveLandscape(true).catch(() => undefined);
    return releaseLandscape;
  }, [releaseLandscape]);

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => {
      console.info("player.close.leave", JSON.stringify({ upright }));
      leave();
    }, upright ? TURN_ANIMATION_MS : TURN_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [closing, upright, leave]);

  return useCallback(() => {
    if (closingRef.current) return;
    if (Platform.OS !== "ios" || IS_TV || AppState.currentState !== "active") {
      leave();
      return;
    }
    closingRef.current = true;
    console.info("player.close.turn_upright");
    void MpvControl.setPaused(true).catch(() => undefined);
    releaseLandscape();
    setClosing(true);
  }, [leave, releaseLandscape]);
}
