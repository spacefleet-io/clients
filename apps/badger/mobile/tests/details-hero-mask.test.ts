/**
 * @test-id DETAILS-HERO-BLANK-001
 * @level component
 * @why On Badger iPhone 0.1.2 (Release, iOS 26.4 simulator, 2026-11-18) the title page hero (UX-PHONE-04) was blank on
 *   every title, the picture loaded and valid. A probe build of that binary drew a masked Rect and an unmasked SvgImage,
 *   but nothing of a masked SvgImage while its `<Mask>` kept the default `maskUnits="objectBoundingBox"`; the same image
 *   under a `maskUnits="userSpaceOnUse"` mask drew with its fade. react-native-svg on iOS sizes an objectBoundingBox
 *   mask from the image's own bounds. The TV backdrop (UX-TV-06) masks its picture the same way. Each mask that fades
 *   an image now spans the whole Svg in user space.
 *
 * The real `DetailsHeroArt` renders with react-test-renderer, react-native-svg as named host elements.
 *
 * @bugfix @regression-proof
 * @req UX-PHONE-04[badger-mobile]
 */
import { createElement } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArtworkSource } from "@space/shared/artworkImage";
import { DetailsHeroArt } from "../src/components/DetailsHeroArt";
import { SVG_ARTWORK_SETTLE_MS } from "../src/components/SvgArtwork";

/** Where each picture stands, by path; a path not named here is still on its way. */
const pictures = vi.hoisted(() => ({ sources: {} as Record<string, ArtworkSource> }));
vi.mock("../src/lib/useMediaImage", () => ({
  useMediaImageSource: (path: string | null): ArtworkSource => (path === null ? { kind: "none" } : pictures.sources[path] ?? { kind: "pending" }),
}));
vi.mock("../src/lib/artworkReread", () => ({ reportArtworkDrawFailed: () => undefined }));
vi.mock("@space/mobile-shell/artwork-image", () => ({ MobileArtworkSpinner: "MobileArtworkSpinner" }));

const file = (path: string) => `file:///cache/assets${path}`;
const onDisk = (...paths: string[]) => paths.forEach((path) => (pictures.sources[path] = { kind: "url", url: file(path) }));

const render = async (posterPath: string | null, backdropPath: string | null = null): Promise<ReactTestRenderer> => {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(createElement(DetailsHeroArt, { posterPath, backdropPath }));
  });
  return renderer!;
};

afterEach(() => {
  pictures.sources = {};
  vi.useRealTimers();
});

const maskOf = (renderer: ReactTestRenderer, masked: ReactTestInstance): ReactTestInstance => {
  const id = /^url\(#(.+)\)$/.exec(String(masked.props.mask))?.[1];
  const masks = renderer.root.findAll((node) => String(node.type) === "Mask" && node.props.id === id);
  expect(masks).toHaveLength(1);
  return masks[0];
};

describe("title page hero mask (DETAILS-HERO-BLANK-001)", () => {
  it("@req UX-PHONE-04 fades the picture under a mask spanning the whole hero in user space", async () => {
    onDisk("/poster.jpg");
    const renderer = await render("/poster.jpg");
    const posters = renderer.root.findAll((node) => node.props.testID === "details-poster" && typeof node.type === "string");
    expect(posters).toHaveLength(1);
    expect(posters[0].props.href).toEqual({ uri: "file:///cache/assets/poster.jpg" });
    const mask = maskOf(renderer, posters[0]);
    console.info("[DETAILS-HERO-BLANK-001] hero mask", JSON.stringify({ id: mask.props.id, maskUnits: mask.props.maskUnits }));
    expect(mask.props).toMatchObject({ x: "0", y: "0", width: "100%", height: "100%", maskUnits: "userSpaceOnUse" });
    // The fade itself is unchanged: one Rect over the whole mask, filled with the hero gradient.
    const rects = mask.findAll((node) => String(node.type) === "Rect");
    expect(rects).toHaveLength(1);
    expect(rects[0].props.fill).toBe("url(#heroFade)");
  });

  it("fades the plain surface the same way while the title has no picture", async () => {
    const renderer = await render(null);
    expect(renderer.root.findAll((node) => node.props.testID === "details-poster")).toHaveLength(0);
    const surfaces = renderer.root.findAll((node) => String(node.type) === "Rect" && node.props.mask !== undefined);
    expect(surfaces).toHaveLength(1);
    expect(maskOf(renderer, surfaces[0]).props.maskUnits).toBe("userSpaceOnUse");
  });
});

describe("[@bugfix][@regression-proof] a new title page picture replaces the shown one with no gap (UX-WAIT-08)", () => {
  const hosts = (renderer: ReactTestRenderer, type: string) => renderer.root.findAll((node) => String(node.type) === type && typeof node.type === "string");
  const look = (renderer: ReactTestRenderer, phase: string) => {
    const seen = {
      pictures: renderer.root
        .findAll((node) => node.props.testID === "details-poster" && typeof node.type === "string")
        .map((node) => [String(node.props.href.uri).split("/").at(-1), node.props.opacity]),
      spinner: hosts(renderer, "MobileArtworkSpinner").length > 0,
    };
    console.info(`[UX-WAIT-08 hero] ${phase}`, JSON.stringify(seen));
    return seen;
  };
  const preload = (renderer: ReactTestRenderer) =>
    renderer.root.find((node) => node.props.testID === "svg-artwork-preload" && typeof node.type === "string");
  const update = (renderer: ReactTestRenderer, posterPath: string | null, backdropPath: string | null = null) =>
    act(async () => renderer.update(createElement(DetailsHeroArt, { posterPath, backdropPath })));
  const settle = () => act(async () => void vi.advanceTimersByTime(SVG_ARTWORK_SETTLE_MS));
  const shown = async (renderer: ReactTestRenderer) => {
    await act(async () => preload(renderer).props.onLoad());
    await settle();
  };

  it("@req UX-WAIT-08[badger-mobile] the old poster stays while the new one downloads, and the backdrop is not flashed", async () => {
    vi.useFakeTimers();
    onDisk("/old.jpg", "/backdrop.jpg");
    const renderer = await render("/old.jpg", "/backdrop.jpg");
    await shown(renderer);
    expect(look(renderer, "old shown")).toEqual({ pictures: [["old.jpg", 1]], spinner: false });
    await update(renderer, "/new.jpg", "/backdrop.jpg");
    expect(look(renderer, "new one downloads")).toEqual({ pictures: [["old.jpg", 1]], spinner: false });
    pictures.sources["/new.jpg"] = { kind: "failed" };
    await update(renderer, "/new.jpg", "/backdrop.jpg");
    expect(look(renderer, "download failed")).toEqual({ pictures: [["old.jpg", 1]], spinner: false });
    onDisk("/new.jpg");
    await update(renderer, "/new.jpg", "/backdrop.jpg");
    expect(look(renderer, "new one drawn unseen")).toEqual({ pictures: [["new.jpg", 0], ["old.jpg", 1]], spinner: false });
    // The Svg itself said nothing (Android, picture already in memory): the system's own load confirms it.
    await act(async () => preload(renderer).props.onLoad());
    expect(look(renderer, "decoded, not settled").pictures).toHaveLength(2);
    await settle();
    expect(look(renderer, "swapped")).toEqual({ pictures: [["new.jpg", 1]], spinner: false });
    await act(async () => renderer.unmount());
  });

  it("@req UX-WAIT-08[badger-mobile] a new poster that will not draw leaves the old one", async () => {
    vi.useFakeTimers();
    onDisk("/old.jpg", "/broken.jpg");
    const renderer = await render("/old.jpg");
    await shown(renderer);
    await update(renderer, "/broken.jpg");
    await act(async () => preload(renderer).props.onError());
    expect(look(renderer, "broken replacement")).toEqual({ pictures: [["old.jpg", 1]], spinner: false });
    await act(async () => renderer.unmount());
  });

  it("@req UX-WAIT-08[badger-mobile] a poster taken away leaves at once", async () => {
    vi.useFakeTimers();
    onDisk("/old.jpg");
    const renderer = await render("/old.jpg");
    await shown(renderer);
    await update(renderer, null);
    expect(look(renderer, "poster removed")).toEqual({ pictures: [], spinner: false });
    await act(async () => renderer.unmount());
  });
});
