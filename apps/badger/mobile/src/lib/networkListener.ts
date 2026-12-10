/**
 * The phone's connectivity, read from the download engine's network state (`@space/mobile-media-proxy/downloads`, the
 * signal Parrot uses too): `useNetworkOnline()` — React hook for connectivity state (OFFL-PLAY-03 greys what is not
 * downloaded when false).
 *
 * It replaced `@react-native-community/netinfo`, which the app never shipped: its require failed at runtime
 * ("networkListener.netinfo.unavailable"), so the phone always counted as online (phone test run, 2026-11-16).
 *
 * Coming back online is not watched here: the device flag alone misses a weak or captive link, and its one-shot
 * recovery left the library offline after the first tunnel. The shared reachability state
 * (`@space/mobile-media-proxy/reachability`, OFFL-NET-01) decides when the server is back, every time.
 */
import { useSyncExternalStore } from "react";
import { getDeviceOnline, subscribeDeviceOnline } from "@space/mobile-media-proxy/downloads";

/** Watch `getNetworkOnline()`; the engine polls only while something subscribes. */
export const subscribeNetworkOnline = subscribeDeviceOnline;

export const getNetworkOnline = getDeviceOnline;

export const useNetworkOnline = (): boolean =>
  useSyncExternalStore(subscribeNetworkOnline, getNetworkOnline, getNetworkOnline);
