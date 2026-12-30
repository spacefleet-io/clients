/**
 * @test-id PARROT-MOBILE-KEPT-LINE-001
 * @level unit
 * @bugfix @regression-proof
 * @req PAR-OFFL-01[parrot]
 * @why A kept album's songs download over Wi-Fi only. On mobile data its line said "Downloading 0 of 2" for as long as
 *   the phone stayed off Wi-Fi; it now says it waits for Wi-Fi, and counts again once the phone is on it.
 * @covers apps/parrot/mobile/src/screens/kept.tsx packages/mobile-media-proxy/src/downloads.ts
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";

const handlers = vi.hoisted(() => new Map<string, (payload: string) => void>());

vi.mock("react-native", () => ({
  NativeModules: {},
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  DeviceEventEmitter: {
    addListener: (name: string, handler: (payload: string) => void) => {
      handlers.set(name, handler);
      return { remove: () => handlers.delete(name) };
    },
  },
}));
vi.mock("@space/mobile-shell/components", () => ({ MobileKeptLine: "Line" }));
vi.mock("@space/mobile-media-proxy/reachability", () => ({ useReach: () => "online" }));
vi.mock("../src/lib/kept", () => ({ getKeptStatus: () => null, subscribeKept: () => () => undefined }));
vi.mock("../src/lib/library", () => ({ listSongs: async () => [] }));
vi.mock("../src/state/session", () => ({ useSession: () => ({}) }));
vi.mock("../src/state/useQuery", () => ({ useQuery: () => ({ data: null }) }));

import { DEVICE_NETWORK_EVENT } from "@space/mobile-media-proxy/downloads";
import { KeptLine, type KeptView } from "../src/screens/kept";

it("says it waits for Wi-Fi while the phone is on mobile data", () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const kept = { entry: () => ({ done: 0, total: 2, bytes: 0 }) } as unknown as KeptView;
  let tree!: ReactTestRenderer;
  act(() => void (tree = create(<KeptLine kind="album" id="al" kept={kept} />)));
  const waits = (networkType: string) => {
    act(() => handlers.get(DEVICE_NETWORK_EVENT)?.(JSON.stringify({ networkType, validated: true })));
    return tree.root.findByType("Line" as unknown as React.ComponentType).props.waitingWifi;
  };
  expect([waits("cellular"), waits("wifi"), waits("none"), waits("ethernet")]).toEqual([true, false, true, false]);
  act(() => tree.unmount());
});
