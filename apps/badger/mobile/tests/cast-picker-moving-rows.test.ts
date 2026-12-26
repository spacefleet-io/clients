/**
 * @test-id MOBILE-CAST-MOVING-001
 * @level unit
 * @why Cast devices join the "Play on" list while it is open and the rows move under the finger: a tap on "This phone"
 *   landed on a TV that had just appeared and the film was cast to it (#8049). A tap right after the rows moved must
 *   not start a cast, in the Play button's picker and in the "Play on TV" sheet.
 * @bugfix
 * @regression-proof
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CastPickerSheet } from "../src/components/CastPickerSheet";
import { PlayOnTvSheet } from "../src/components/PlayOnTvSheet";
import type { PickerSheet } from "../src/components/usePickerSheet";
import type { CastDeviceInfo } from "../src/lib/cast/castPicker";

const TAG = "[cast-picker-moving-rows]";
const relay = vi.hoisted(() => ({ answer: (_: unknown): void => undefined }));

vi.mock("@space/mobile-mpv-playback", () => ({
  AirPlayPlayer: { getRoute: async () => null },
  AirPlayRoutePickerView: null,
}));
vi.mock("lucide-react-native", () => ({ Smartphone: () => null, Cast: () => null, Tv: () => null }));
vi.mock("react-native-google-cast", () => ({
  CastContext: { getDiscoveryManager: () => ({ startDiscovery: async () => undefined }) },
}));
vi.mock("@space/mobile-shell/i18n", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@space/mobile-shell/bottom-sheet", () => ({
  MobileSheetScrollView: ({ children }: { children: React.ReactNode }) => React.createElement("Scroll", null, children),
}));
vi.mock("../src/components/BottomSheet", () => ({
  BottomSheet: ({ children }: { children: React.ReactNode }) => React.createElement("BottomSheet", null, children),
}));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "token" }) }));
vi.mock("../src/lib/playOnTv/appRelay", () => ({
  createAppRelay: async () => ({ transport: { listPeers: () => new Promise((resolve) => (relay.answer = resolve)) } }),
}));

const sheet = { visible: true, open: () => undefined, close: (after?: () => void) => after?.(), closed: () => undefined } as PickerSheet;
const salon: CastDeviceInfo = { deviceId: "salon", friendlyName: "Salon", modelName: "Chromecast" };
const bedroom: CastDeviceInfo = { deviceId: "bedroom", friendlyName: "Bedroom", modelName: "Nest Hub" };

let tree: ReactTestRenderer;
const press = (testID: string) => {
  const row = tree.root.findAll((n) => n.props.testID === testID && typeof n.props.onPress === "function")[0];
  act(() => row.props.onPress());
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => tree.unmount());
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  vi.useRealTimers();
});

describe("cast rows that move under the finger", () => {
  /** @req INTG-CAST-02[badger-mobile] */
  it("ignores a tap on a TV that just appeared in the Play picker, then takes it", async () => {
    const taps: string[] = [];
    const picker = (devices: CastDeviceInfo[]) =>
      React.createElement(CastPickerSheet, { sheet, devices, onPhone: () => taps.push("phone"), onTarget: (t) => taps.push(t.name) });
    await act(async () => void (tree = create(picker([]))));
    await act(async () => void vi.advanceTimersByTime(5_000));
    await act(async () => tree.update(picker([bedroom])));
    act(() => void vi.advanceTimersByTime(100));
    press("cast-target-bedroom");
    console.info(TAG, "100 ms after the device appeared:", taps);
    expect(taps).toEqual([]);
    press("cast-target-phone");
    expect(taps).toEqual(["phone"]);
    act(() => void vi.advanceTimersByTime(500));
    press("cast-target-bedroom");
    expect(taps).toEqual(["phone", "Bedroom"]);

    // The same devices in a new array (the SDK republishes its list) move nothing.
    await act(async () => tree.update(picker([{ ...bedroom }])));
    press("cast-target-bedroom");
    expect(taps).toEqual(["phone", "Bedroom", "Bedroom"]);

    // A second device shifts the first one: both rows wait.
    await act(async () => tree.update(picker([salon, bedroom])));
    press("cast-target-bedroom");
    press("cast-target-salon");
    expect(taps).toHaveLength(3);
  });

  /** @req INTG-CAST-02[badger-mobile] */
  it("ignores taps in the Play on TV sheet while the Badger TVs or the cast devices are joining the list", async () => {
    const taps: string[] = [];
    const picker = (devices: CastDeviceInfo[]) =>
      React.createElement(PlayOnTvSheet, { sheet, devices, onPick: (tv) => taps.push(tv.name), onCast: (t) => taps.push(t.name) });
    await act(async () => void (tree = create(picker([bedroom]))));
    await act(async () => void vi.advanceTimersByTime(5_000));
    await act(async () => relay.answer({ ok: true, peers: [{ peerId: "tv1", kind: "tv", name: "Living room" }] }));
    const pressTv = () => {
      const row = tree.root.findAll((n) => n.props.accessibilityLabel === "Living room" && typeof n.props.onPress === "function")[0];
      act(() => row.props.onPress());
    };
    press("cast-target-bedroom");
    pressTv();
    console.info(TAG, "right after the Badger TV joined:", taps);
    expect(taps).toEqual([]);
    act(() => void vi.advanceTimersByTime(500));
    pressTv();
    press("cast-target-bedroom");
    expect(taps).toEqual(["Living room", "Bedroom"]);
    await act(async () => tree.update(picker([bedroom, salon])));
    pressTv();
    expect(taps).toHaveLength(2);
  });
});
