/**
 * @test-id MOBILE-CAST-TEST-LAUNCH-001
 * @level unit
 * @why A test on the home network must never see, and so never cast to, a real TV (REL-TEST-94). Run 100679 did: the app
 *   searched with an unknown receiver id and still listed one. A test launch must not search at all.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerCastPicker } from "../src/components/PlayerCastPicker";
import { PlayOnTvSheet } from "../src/components/PlayOnTvSheet";
import type { PickerSheet } from "../src/components/usePickerSheet";

const TAG = "[cast-test-launch]";
const native = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, searches: 0 }));

vi.mock("react-native", async () => {
  const base = (await import("./setup/reactNativeMock")).reactNativeBase() as Record<string, unknown>;
  return {
    ...base,
    Platform: { ...(base.Platform as object), OS: "ios", isTV: false },
    Settings: { get: (key: string) => native.settings[key] },
  };
});
vi.mock("react-native-google-cast", () => ({
  CastContext: { getDiscoveryManager: () => ({ startDiscovery: async () => void native.searches++ }) },
  useDevices: () => [],
}));
vi.mock("@space/mobile-shell/i18n", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@space/mobile-shell/bottom-sheet", () => ({ MobileSheetScrollView: () => null }));
vi.mock("../src/components/BottomSheet", () => ({ BottomSheet: () => null }));
vi.mock("../src/components/CastPickerSheet", () => ({ CastPickerSheet: () => null }));
vi.mock("../src/components/CastTargetRows", () => ({ CastTargetRows: () => null }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "token" }) }));
vi.mock("../src/lib/playOnTv/appRelay", () => ({ createAppRelay: async () => null }));

const sheet = { visible: true, open: () => undefined, close: (after?: () => void) => after?.(), closed: () => undefined } as PickerSheet;
const pickers = {
  "the player's picker": () => React.createElement(PlayerCastPicker, { onClose: () => undefined, onTarget: () => undefined }),
  "Play on TV": () => React.createElement(PlayOnTvSheet, { sheet, devices: [], onPick: () => undefined, onCast: () => undefined }),
};

let tree: ReactTestRenderer | undefined;
beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  native.settings = {};
  native.searches = 0;
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

describe("cast discovery on an iPhone started by a UI test", () => {
  /** @req REL-TEST-94[ci] @bugfix @regression-proof (#8335) */
  it.each(Object.entries(pickers))("%s searches for no device", async (name, element) => {
    native.settings = { SFTestLaunch: true };
    await act(async () => void (tree = create(element())));
    console.info(TAG, name, "test launch, searches:", native.searches);
    expect(native.searches).toBe(0);
  });

  /** @req INTG-CAST-01[badger-mobile] */
  it.each(Object.entries(pickers))("%s searches on a normal launch", async (name, element) => {
    await act(async () => void (tree = create(element())));
    console.info(TAG, name, "normal launch, searches:", native.searches);
    expect(native.searches).toBe(1);
  });

  /** @req REL-TEST-94[ci] @bugfix @regression-proof (#8335) */
  it("no screen starts a search around the shared check", () => {
    const src = resolve(__dirname, "../src");
    const callers = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && readFileSync(join(src, file), "utf8").includes(".startDiscovery("))
      .map((file) => file.replaceAll("\\", "/"));
    console.info(TAG, "startDiscovery callers:", callers);
    expect(callers).toEqual(["lib/cast/castDiscovery.ts"]);
  });

  /** @req REL-TEST-94[ci] @bugfix @regression-proof (#8335) */
  it("the app tells JS about a UI test launch and never lets the Cast SDK search by itself then", () => {
    const delegate = readFileSync(resolve(__dirname, "../ios/SpaceBadgerMobile/AppDelegate.swift"), "utf8");
    const cast = delegate.slice(delegate.indexOf("let testLaunch"), delegate.indexOf("GCKCastContext.setSharedInstanceWith"));
    console.info(TAG, "AppDelegate cast setup:\n" + cast);
    expect(cast).toMatch(/let testLaunch = ProcessInfo\.processInfo\.environment\["SF_SILENT"\] == "1"/);
    expect(cast).toMatch(/if testLaunch \{[^}]*disableDiscoveryAutostart = true[^}]*UserDefaults\.standard\.register\(defaults: \["SFTestLaunch": true\]\)/);
  });
});
