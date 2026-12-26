// @vitest-environment jsdom
/**
 * @test-id UX-ART-REPLACE-DESKTOP-001
 * @level component (real MediaImage + useMediaImageSource; storage, keys and the local cache are fakes)
 * @req UX-WAIT-08
 *
 * Why this exists: a title already on screen that got a new picture lost its poster to the loading mark until the new
 * one was downloaded. Chris 2026-12-26: "the user shouldn't see a poster not rendered if it's being updated even though
 * there is a local cached version of it." The old picture stays until the new one is drawn.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log = (phase: string, data?: unknown) => console.info(`[artwork-replacement-desktop] ${phase}`, data === undefined ? "" : JSON.stringify(data));

type Download = { resolve: (url: string) => void; reject: (error: Error) => void };
const fakes = vi.hoisted(() => ({ downloads: new Map<string, Download[]>(), cache: new Map<string, string>() }));

vi.mock("@/auth", () => ({ useAuth: () => ({ token: "token" }) }));
vi.mock("@/lib/onboarding", () => ({ getStoredLibraryKey: async () => "library-key" }));
vi.mock("@/lib/assets", () => ({
  getDecryptedAssetUrl: (_token: string, _key: string, ref: string) =>
    new Promise<string>((resolve, reject) => {
      fakes.downloads.set(ref, [...(fakes.downloads.get(ref) ?? []), { resolve, reject }]);
    }),
}));
vi.mock("@/lib/artworkHeal", () => ({ getDesktopArtworkHealer: () => null }));
vi.mock("@/lib/artworkCache", () => ({
  getRendererArtworkStore: () => ({ get: async (key: string) => fakes.cache.get(key) ?? null, put: async () => undefined }),
  currentArtworkSession: () => 1,
  mayWriteArtwork: () => false,
}));
vi.mock("@/lib/playbackBackdrop", () => ({ objectUrlToDataUrl: async () => null }));

import MediaImage from "../src/renderer/src/components/MediaImage";

const ref = (name: string) => `asset:image/jpeg::assets/${name}.txt`;
let container: HTMLDivElement;
let root: Root;

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};
const show = async (path: string | null, owner = "heat", kind: "poster" | "backdrop" = "poster") => {
  await act(async () => root.render(<MediaImage path={path} owner={owner} alt="art" kind={kind} />));
  await settle();
};
const answer = async (name: string, how: "ok" | "fail") => {
  const download = fakes.downloads.get(ref(name))?.shift();
  if (!download) throw new Error(`no download of ${name} is waiting`);
  await act(async () => (how === "ok" ? download.resolve(`blob:${name}`) : download.reject(new Error("Network request failed"))));
  await settle();
};
const draw = (name: string, type: "load" | "error" = "load") =>
  act(async () => void container.querySelector(`img[src="blob:${name}"]`)!.dispatchEvent(new Event(type)));
/** What the user sees: the look, the pictures at full opacity from bottom to top, and any mark over them. */
const look = () => ({
  phase: container.querySelector("[data-artwork]")!.getAttribute("data-artwork"),
  visible: [...container.querySelectorAll("img")].filter((img) => img.classList.contains("opacity-100")).map((img) => img.getAttribute("src")),
  spinner: container.querySelector('[data-testid="artwork-spinner"]') !== null,
  fallback: container.querySelector('[data-testid="artwork-fallback"]') !== null,
});
const shows = (name: string) => ({ phase: "loaded", visible: [`blob:${name}`], spinner: false, fallback: false });
const step = (phase: string) => {
  const seen = look();
  log(phase, seen);
  return seen;
};
const showOld = async (kind: "poster" | "backdrop" = "poster") => {
  await show(ref("old"), "heat", kind);
  await answer("old", "ok");
  await draw("old");
  expect(step("the old picture is on screen")).toEqual(shows("old"));
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  fakes.downloads.clear();
  fakes.cache.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("[@bugfix][@regression-proof] a new picture replaces the one on screen with no gap (UX-WAIT-08)", () => {
  it.each(["poster", "backdrop"] as const)("@req UX-WAIT-08[badger-desktop] a %s stays until its replacement is downloaded and drawn", async (kind) => {
    await showOld(kind);
    await show(ref("new"), "heat", kind);
    expect(step("the replacement downloads")).toEqual(shows("old"));
    await answer("new", "ok");
    const drawing = step("the replacement is drawn under the old picture");
    expect(drawing).toEqual({ ...shows("old"), visible: ["blob:new", "blob:old"] });
    await draw("new");
    expect(step("swapped")).toEqual(shows("new"));
  });

  it("@req UX-WAIT-08[badger-desktop] a failed download keeps the old picture, and the retry swaps the new one in", async () => {
    await showOld();
    await show(ref("new"));
    await answer("new", "fail");
    expect(step("the download failed")).toEqual(shows("old"));
    await act(async () => void window.dispatchEvent(new Event("online")));
    await settle();
    await answer("new", "ok");
    await draw("new");
    expect(step("the retry got through")).toEqual(shows("new"));
  });

  it("@req UX-WAIT-08[badger-desktop] a second replacement during the first goes straight from the old picture to the last", async () => {
    await showOld();
    await show(ref("first"));
    await show(ref("second"));
    expect(step("the second replacement downloads")).toEqual(shows("old"));
    await answer("first", "ok");
    expect(step("the first answers late")).toEqual(shows("old"));
    await answer("second", "ok");
    await draw("second");
    expect(step("swapped")).toEqual(shows("second"));
  });

  it("@req UX-WAIT-08[badger-desktop] a picture not copied yet (a provider path) keeps the old one until its copy is here", async () => {
    await showOld();
    await show("/provider.jpg");
    expect(step("the new picture is not copied yet")).toEqual(shows("old"));
    await show(ref("copy"));
    await answer("copy", "ok");
    await draw("copy");
    expect(step("the copy is here")).toEqual(shows("copy"));
  });

  it("@req UX-WAIT-08[badger-desktop] a removed picture shows the fallback, and another title never shows the previous one", async () => {
    await showOld();
    await show(null);
    expect(step("the picture was removed")).toEqual({ phase: "failed", visible: [], spinner: false, fallback: true });
    await show(ref("back"));
    await answer("back", "ok");
    await draw("back");
    await show(ref("alien"), "alien");
    expect(step("the tile shows another title")).toEqual({ phase: "loading", visible: [], spinner: true, fallback: false });
  });

  it("@req UX-WAIT-08[badger-desktop] a first copy shows the loading mark, then the picture, as before", async () => {
    await show("/provider.jpg");
    expect(step("not copied yet").phase).toBe("loading");
    await show(ref("copy"));
    expect(step("the copy downloads")).toEqual({ phase: "loading", visible: [], spinner: true, fallback: false });
    await answer("copy", "ok");
    await draw("copy");
    expect(step("the copy is here")).toEqual(shows("copy"));
  });
});
