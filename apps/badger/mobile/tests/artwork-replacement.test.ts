/**
 * @test-id UX-ART-REPLACE-MOBILE-001
 * @level component (real MediaArtwork, MobileArtworkImage and useMediaImageSource; files and storage are fakes)
 * @req UX-WAIT-08
 *
 * Why this exists: a title already on screen that got a new picture lost its poster to the loading mark until the new
 * one was downloaded. Chris 2026-12-26: "the user shouldn't see a poster not rendered if it's being updated even though
 * there is a local cached version of it." The old picture stays until the new one is drawn. The same tile draws every
 * poster, still, face and backdrop of the phone and TV apps.
 */
import { createElement } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOBILE_ARTWORK_COVER_MS } from "@space/mobile-shell/artwork-image";
import { MediaArtwork } from "../src/components/MediaArtwork";

type Download = { resolve: (url: string) => void; reject: (error: Error) => void };
const edge = vi.hoisted(() => ({
  files: new Map<string, string>(),
  downloads: new Map<string, Download[]>(),
  forgotten: [] as string[],
  recover: new Set<() => void>(),
}));

vi.mock("react-native", () => {
  class Value {
    constructor(public value: number) {}
  }
  return {
    AccessibilityInfo: { isReduceMotionEnabled: () => Promise.resolve(false), addEventListener: () => ({ remove: () => undefined }) },
    ActivityIndicator: "ActivityIndicator",
    Animated: { Value, View: "AnimatedView", timing: () => ({ start: () => undefined, stop: () => undefined }) },
    Dimensions: { get: () => ({ width: 400, height: 800 }) },
    Image: "Image",
    Platform: { OS: "android", isTV: false },
    StyleSheet: { create: <T>(styles: T) => styles, absoluteFill: {}, absoluteFillObject: {} },
    Text: "Text",
    View: "View",
  };
});
vi.mock("lucide-react-native", () => ({ Film: "FilmIcon", UserRound: "PersonIcon" }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "session-token" }) }));
vi.mock("../src/lib/onboarding", () => ({ getStoredLibraryKey: async () => "library-key" }));
vi.mock("@space/mobile-media-proxy/reachability", () => ({
  onReachable: (callback: () => void) => {
    edge.recover.add(callback);
    return () => void edge.recover.delete(callback);
  },
}));
vi.mock("../src/lib/assets", () => ({
  getCachedAssetUrl: (path: string) => edge.files.get(path) ?? null,
  confirmCachedAsset: async (path: string) => edge.files.has(path),
  forgetCachedAsset: async (path: string) => {
    edge.forgotten.push(path);
    edge.files.delete(path);
  },
  getDecryptedAssetUrl: (path: string) =>
    new Promise<string>((resolve, reject) => {
      edge.downloads.set(path, [...(edge.downloads.get(path) ?? []), { resolve, reject }]);
    }),
}));

const ref = (name: string) => `asset:image/jpeg::assets/${name}.txt`;
const file = (name: string) => `file:///cache/${name}.jpg`;
let renderer: ReactTestRenderer | null = null;

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => void (await new Promise((r) => setImmediate(r))));
};
const show = async (path: string | null, owner = "heat", kind: "poster" | "backdrop" = "poster") => {
  const element = createElement(MediaArtwork, { path, owner, kind, label: "Heat" });
  await act(async () => {
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
  await settle();
};
const answer = async (name: string, how: "ok" | "fail") => {
  const download = edge.downloads.get(ref(name))?.shift();
  if (!download) throw new Error(`no download of ${name} is waiting`);
  await act(async () => {
    if (how === "ok") {
      edge.files.set(ref(name), file(name));
      download.resolve(file(name));
    } else download.reject(new Error("Network request failed"));
  });
  await settle();
};
const all = (type: string) => renderer!.root.findAll((node: ReactTestInstance) => String(node.type) === type);
const image = (name: string) => {
  const found = all("Image").find((node) => (node.props.source as { uri: string }).uri === file(name));
  if (!found) throw new Error(`${name} is not in the tile`);
  return found;
};
const draw = async (name: string) => {
  await act(async () => image(name).props.onLoad());
  await act(async () => void (await new Promise((r) => setTimeout(r, MOBILE_ARTWORK_COVER_MS + 20))));
};
const breakDraw = async (name: string) => {
  await act(async () => image(name).props.onError({ nativeEvent: { error: "file not found" } }));
  await settle();
};
const byId = (testID: string) => renderer!.root.findAll((node) => node.props.testID === testID && typeof node.type === "string").length > 0;
/** What the user sees: the pictures from bottom to top, whether the placeholder covers them, and any mark over them. */
const step = (phase: string) => {
  const seen = {
    pictures: all("Image").map((node) => (node.props.source as { uri: string }).uri),
    covered: byId("artwork-cover"),
    spinner: byId("artwork-spinner"),
    fallback: byId("artwork-fallback"),
  };
  console.info(`[artwork-replacement-mobile] ${phase}`, JSON.stringify(seen));
  return seen;
};
const shows = (...names: string[]) => ({ pictures: names.map(file), covered: false, spinner: false, fallback: false });
const waitSpinner = () => act(async () => void (await new Promise((r) => setTimeout(r, 180))));
const showOld = async (kind: "poster" | "backdrop" = "poster") => {
  await show(ref("old"), "heat", kind);
  await answer("old", "ok");
  await draw("old");
  expect(step("the old picture is on screen")).toEqual(shows("old"));
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  edge.files.clear();
  edge.downloads.clear();
  edge.forgotten = [];
  edge.recover.clear();
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

describe("[@bugfix][@regression-proof] a new picture replaces the one on screen with no gap (UX-WAIT-08)", () => {
  it.each(["poster", "backdrop"] as const)("@req UX-WAIT-08[badger-mobile,badger-tv] a %s stays until its replacement is downloaded and drawn", async (kind) => {
    await showOld(kind);
    await show(ref("new"), "heat", kind);
    await waitSpinner();
    expect(step("the replacement downloads")).toEqual(shows("old"));
    await answer("new", "ok");
    expect(step("the replacement is drawn under the old picture")).toEqual(shows("new", "old"));
    await act(async () => image("new").props.onLoad());
    expect(step("swapped")).toEqual(shows("new"));
  });

  it("@req UX-WAIT-08[badger-mobile,badger-tv] a failed download keeps the old picture, and the retry swaps the new one in", async () => {
    await showOld();
    await show(ref("new"));
    await answer("new", "fail");
    await waitSpinner();
    expect(step("the download failed")).toEqual(shows("old"));
    await act(async () => edge.recover.forEach((back) => back()));
    await settle();
    await answer("new", "ok");
    await draw("new");
    expect(step("the retry got through")).toEqual(shows("new"));
  });

  it("@req UX-WAIT-08[badger-mobile,badger-tv] a second replacement during the first goes straight from the old picture to the last", async () => {
    await showOld();
    await show(ref("first"));
    await show(ref("second"));
    await answer("first", "ok");
    expect(step("the first answers late")).toEqual(shows("old"));
    await answer("second", "ok");
    await draw("second");
    expect(step("swapped")).toEqual(shows("second"));
  });

  it("@req UX-WAIT-08[badger-mobile,badger-tv] a picture not copied yet (a provider path) keeps the old one until its copy is here", async () => {
    await showOld();
    await show("/provider.jpg");
    await waitSpinner();
    expect(step("the new picture is not copied yet")).toEqual(shows("old"));
    await show(ref("copy"));
    await answer("copy", "ok");
    await draw("copy");
    expect(step("the copy is here")).toEqual(shows("copy"));
  });

  it("@req UX-WAIT-08[badger-mobile,badger-tv] the old file leaving the device meanwhile neither blames the new picture nor stops it", async () => {
    await showOld();
    await show(ref("new"));
    edge.files.delete(ref("old"));
    expect(step("the old file was evicted, its picture is still drawn")).toEqual(shows("old"));
    await breakDraw("old");
    await waitSpinner();
    const lost = step("the system dropped the old picture and could not draw it again");
    expect(lost).toEqual({ pictures: [], covered: false, spinner: false, fallback: true });
    expect(edge.forgotten).toEqual([]);
    await answer("new", "ok");
    await draw("new");
    expect(step("the new picture is here")).toEqual(shows("new"));
  });

  it("@req UX-WAIT-08[badger-mobile,badger-tv] a new file that will not draw keeps the old picture and is downloaded again", async () => {
    await showOld();
    await show(ref("damaged"));
    await answer("damaged", "ok");
    await breakDraw("damaged");
    expect(step("the new file is damaged")).toEqual(shows("old"));
    expect(edge.forgotten).toEqual([ref("damaged")]);
    await answer("damaged", "ok");
    await draw("damaged");
    expect(step("downloaded again")).toEqual(shows("damaged"));
  });

  it("@req UX-WAIT-08[badger-mobile,badger-tv] a removed picture shows the fallback, and another title never shows the previous one", async () => {
    await showOld();
    await show(null);
    expect(step("the picture was removed")).toEqual({ pictures: [], covered: false, spinner: false, fallback: true });
    await show(ref("back"));
    await answer("back", "ok");
    await draw("back");
    await show(ref("alien"), "alien");
    expect(step("the tile shows another title").pictures).toEqual([]);
  });

  it("@req UX-WAIT-08[badger-mobile,badger-tv] a first copy shows the loading mark, then the picture, as before", async () => {
    await show("/provider.jpg");
    await show(ref("copy"));
    await waitSpinner();
    expect(step("the copy downloads")).toEqual({ pictures: [], covered: false, spinner: true, fallback: false });
    await answer("copy", "ok");
    expect(step("the copy is drawn behind the placeholder").covered).toBe(true);
    await draw("copy");
    expect(step("the copy is here")).toEqual(shows("copy"));
  });
});
