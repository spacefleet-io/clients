/**
 * @test-id MOBILE-SHELL-ARTWORK-IMAGE-001
 * @level unit
 * @req UX-WAIT-03
 * @req UX-WAIT-08[badger-mobile,badger-tv]
 * @why Chris 2026-11-16: a poster still loading showed as a plain black box, which "looks like something is broken and
 *   doesn't say something is happening". The phone and TV tile shows the platform's small spinner while it waits (a
 *   still ring under reduced motion), fades the picture in on the native driver, and falls back to an icon with the
 *   title (or the caller's own fallback, a face's initials), never a spinner forever.
 *   Chris 2026-12-25: posters and cast faces stayed empty on the Apple TV. Their pictures were loaded, but left fully
 *   transparent: the native fade reported it had finished without the view changing. A lost fade must never hide one.
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `lost`: the native side reports nothing and changes nothing, as seen on the Apple TV.
const fades = vi.hoisted(() => ({ lost: false, timings: [] as { toValue: number; duration: number; useNativeDriver: boolean }[] }));
const a11y = vi.hoisted(() => ({ listeners: [] as ((enabled: boolean) => void)[] }));

vi.mock("react-native", () => {
  class Value {
    value: number;
    constructor(value: number) {
      this.value = value;
    }
    setValue(next: number) {
      this.value = next;
    }
  }
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(false),
      addEventListener: (event: string, listener: (enabled: boolean) => void) => {
        if (event === "reduceMotionChanged") a11y.listeners.push(listener);
        return { remove: () => undefined };
      },
    },
    ActivityIndicator: "ActivityIndicator",
    Animated: {
      Value,
      View: "AnimatedView",
      Image: "AnimatedImage",
      timing: (value: Value, config: { toValue: number; duration: number; useNativeDriver: boolean }) => {
        fades.timings.push(config);
        return { start: () => void (fades.lost || value.setValue(config.toValue)), stop: () => undefined };
      },
    },
    Image: "Image",
    Platform: { isTV: false },
    StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: {}, absoluteFillObject: {} },
    Text: "Text",
    View: "View",
  };
});
vi.mock("lucide-react-native", () => ({ Film: "FilmIcon", UserRound: "PersonIcon" }));
vi.mock("../src/theme", () => ({
  useMobileShellTheme: () => ({ colors: { bg: "#121421", surface: "#242638", textMuted: "#b6bace" }, font: { family: { sans: "Inter" } } }),
}));

import { ARTWORK_LOAD_TIMEOUT_MS, ARTWORK_SPINNER_DELAY_MS, type ArtworkSource } from "@space/shared/artworkImage";
import {
  MOBILE_ARTWORK_COVER_MS,
  MOBILE_ARTWORK_FADE_MS,
  MobileArtworkImage,
  type MobileArtworkImageProps,
} from "../src/components/mobile-artwork-image";

let renderer: ReactTestRenderer | null = null;
const all = (type: string) => renderer!.root.findAll((n: ReactTestInstance) => (n.type as unknown) === type);
const byId = (testID: string) => renderer!.root.findAll((n) => n.props.testID === testID && typeof n.type === "string");
/** The opacity of what still hides the picture: its own, and the cover's over it. */
const hidden = () => ({
  own: all("Image")[0]?.props.style?.opacity ?? 1,
  cover: (byId("artwork-cover")[0]?.props.style[1].opacity.value as number | undefined) ?? null,
});
const look = () => {
  const image = all("Image")[0];
  const fallback = byId("artwork-fallback")[0];
  return {
    spinner: all("ActivityIndicator").length > 0,
    ring: byId("artwork-spinner").length > 0 && all("ActivityIndicator").length === 0,
    image: image ? (image.props.source as { uri: string }).uri : null,
    fallback: fallback ? fallback.findAll((n) => (n.type as unknown) === "Text").map((n) => n.props.children) : null,
    icon: fallback
      ? fallback.findAll((n) => (n.type as unknown) === "FilmIcon" || (n.type as unknown) === "PersonIcon").map((n) => String(n.type))
      : null,
  };
};
const render = (source: ArtworkSource, props: Partial<MobileArtworkImageProps> = {}) =>
  act(() => {
    const element = <MobileArtworkImage source={source} label="Heat" {...props} />;
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  fades.timings = [];
  fades.lost = false;
  renderer = null;
});

afterEach(() => {
  act(() => renderer?.unmount());
  vi.useRealTimers();
});

describe("MobileArtworkImage (UX-WAIT-03)", () => {
  it("shows the platform spinner after 150 ms while the picture is fetched, then fades the picture in once drawn", async () => {
    render({ kind: "pending" });
    // The OS answers that motion is allowed: the module-wide reduced-motion store leaves its still default.
    await act(async () => {
      await Promise.resolve();
    });
    const early = look();
    advance(ARTWORK_SPINNER_DELAY_MS);
    const waiting = look();
    render({ kind: "url", url: "file:///heat.jpg" });
    const drawing = look();
    const covered = hidden();
    act(() => all("Image")[0]!.props.onLoad());
    const loaded = look();
    advance(MOBILE_ARTWORK_COVER_MS);
    const shown = hidden();
    const image = all("Image")[0]!;
    console.info("[MOBILE-SHELL-ARTWORK-IMAGE-001] looks", JSON.stringify({ early, waiting, drawing, covered, loaded, shown, fades: fades.timings }));
    expect(early.spinner).toBe(false);
    expect(waiting).toMatchObject({ spinner: true, image: null, fallback: null });
    expect(drawing).toMatchObject({ spinner: true, image: "file:///heat.jpg", fallback: null });
    expect(loaded).toMatchObject({ spinner: false, ring: false, image: "file:///heat.jpg", fallback: null });
    expect(covered, "a picture still drawing stays behind the placeholder").toEqual({ own: 1, cover: 1 });
    expect(fades.timings.at(-1)).toEqual({ toValue: 0, duration: MOBILE_ARTWORK_FADE_MS, useNativeDriver: true });
    expect(shown, "the picture ends fully shown").toEqual({ own: 1, cover: null });
    expect(image.props.resizeMethod).toBe("resize");
  });

  it.each([{ decorative: false }, { decorative: true }])("a fade the native side loses still ends on the picture ($decorative)", ({ decorative }) => {
    fades.lost = true;
    render({ kind: "url", url: "file:///heat.jpg" }, { decorative });
    act(() => all("Image")[0]!.props.onLoad());
    const lost = hidden();
    advance(MOBILE_ARTWORK_COVER_MS);
    const shown = hidden();
    render({ kind: "url", url: "file:///heat-2.jpg" }, { decorative });
    const next = hidden();
    act(() => all("Image")[0]!.props.onLoad());
    advance(MOBILE_ARTWORK_COVER_MS);
    const nextShown = hidden();
    console.info("[MOBILE-SHELL-ARTWORK-IMAGE-001] lost fade", JSON.stringify({ decorative, lost, shown, next, nextShown }));
    expect(lost).toEqual({ own: 1, cover: 1 });
    expect(shown).toEqual({ own: 1, cover: null });
    expect(next, "a replacement goes in under the picture on screen, with no cover (UX-WAIT-08)").toEqual({ own: 1, cover: null });
    expect(all("Image").map((node) => node.props.source.uri), "and is the one left once drawn").toEqual(["file:///heat-2.jpg"]);
    expect(nextShown).toEqual({ own: 1, cover: null });
  });

  it("under reduced motion the spinner is a still ring", () => {
    render({ kind: "pending" });
    act(() => a11y.listeners.forEach((listener) => listener(true)));
    advance(ARTWORK_SPINNER_DELAY_MS);
    const still = look();
    act(() => a11y.listeners.forEach((listener) => listener(false)));
    console.info("[MOBILE-SHELL-ARTWORK-IMAGE-001] reduced", JSON.stringify(still));
    expect(still).toMatchObject({ spinner: false, ring: true });
  });

  it("a picture that will not draw shows the film icon and the title, and tells the app's error log", () => {
    const onImageError = vi.fn();
    render({ kind: "url", url: "file:///broken.jpg" }, { onImageError });
    act(() => all("Image")[0]!.props.onError({ nativeEvent: { error: "decode" } }));
    const failed = look();
    console.info("[MOBILE-SHELL-ARTWORK-IMAGE-001] error", JSON.stringify(failed));
    expect(failed).toEqual({ spinner: false, ring: false, image: null, fallback: ["Heat"], icon: ["FilmIcon"] });
    expect(onImageError).toHaveBeenCalledTimes(1);
  });

  it("a stalled fetch moves to the fallback after 15 s, never a spinner forever; a face shows its own fallback", () => {
    render({ kind: "pending" }, { icon: "person", label: undefined, fallback: React.createElement("Text", null, "AP") });
    advance(ARTWORK_LOAD_TIMEOUT_MS - 1);
    const before = look();
    advance(1);
    const after = look();
    console.info("[MOBILE-SHELL-ARTWORK-IMAGE-001] stall", JSON.stringify({ before, after }));
    expect(before.fallback).toBeNull();
    expect(after).toEqual({ spinner: false, ring: false, image: null, fallback: ["AP"], icon: [] });
  });

  it("no picture shows the person icon alone for a face; a decorative backdrop shows neither spinner nor fallback", () => {
    render({ kind: "none" }, { icon: "person", label: undefined });
    expect(look()).toEqual({ spinner: false, ring: false, image: null, fallback: [], icon: ["PersonIcon"] });
    act(() => renderer!.unmount());
    renderer = null;
    render({ kind: "pending" }, { decorative: true });
    advance(ARTWORK_LOAD_TIMEOUT_MS);
    expect(look()).toEqual({ spinner: false, ring: false, image: null, fallback: null, icon: null });
  });
});
