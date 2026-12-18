/**
 * @test-id MOBILE-APP-PULL-REFRESH-001
 * @level component
 * @req PAR-REFRESH-01
 * @why Chris 2026-12-18: pull to refresh was per screen (only Albums, Playlists and the empty library), so his stale
 *   Parrot Home could not be refreshed. Every page's list now takes the app's one refresh from `AppRefreshProvider`
 *   through `useAppRefreshScroll`; Settings' button uses the same refresh and the same spinner.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "android", isTV: false }));
vi.mock("react-native", () => ({ Platform: platform, RefreshControl: "RefreshControl", ScrollView: "ScrollView", View: "View" }));
const sky = vi.hoisted(() => ({ onScrollBeginDrag: vi.fn(), onScrollEndDrag: vi.fn() }));
vi.mock("../src/components/mobile-sky-cover", () => ({ useSkyScroll: () => sky }));

import { AppRefreshProvider, useAppRefresh, useAppRefreshScroll, type PullToRefresh } from "../src/pull-to-refresh";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** A page: its list spreads the app's scroll props, like every Parrot page. */
const Page = () => {
  const scroll = useAppRefreshScroll();
  return <ScrollViewHost {...scroll} />;
};
const ScrollViewHost = (props: Record<string, unknown>) => React.createElement("ScrollView", props);

/** Settings' Refresh button: the same refresh and spinner. */
let button: PullToRefresh | null = null;
const SettingsButton = () => {
  button = useAppRefresh();
  return null;
};

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  platform.OS = "android";
  platform.isTV = false;
  button = null;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
  vi.useRealTimers();
});

const render = async (element: React.ReactElement) => {
  await act(async () => {
    renderer = create(element);
  });
  return renderer!.root;
};

const list = (root: ReturnType<ReactTestRenderer["root"]["findByType"]>) => root.findByType("ScrollView" as never).props as Record<string, unknown>;
const control = (root: ReactTestRenderer["root"]) => {
  const element = (root.findByType("ScrollView" as never).props as { refreshControl?: React.ReactElement<{ refreshing: boolean; onRefresh: () => void; testID: string }> }).refreshControl;
  return element ? { type: element.type, ...element.props } : null;
};

describe("the app's one pull to refresh, on every page", () => {
  it("@req PAR-REFRESH-01[parrot] @req UX-REFRESH-01[parrot] a page's list gets the app refresh; pulling runs it once and shows the shared spinner until it ends", async () => {
    const run = Promise.withResolvers<void>();
    const refresh = vi.fn(() => run.promise);
    const root = await render(
      <AppRefreshProvider refresh={refresh} tint="#0f0">
        <Page />
        <SettingsButton />
      </AppRefreshProvider>,
    );
    const pull = control(root);
    console.info("[app-pull-refresh:control]", JSON.stringify(pull && { type: pull.type, testID: pull.testID, refreshing: pull.refreshing }));
    expect(pull).toMatchObject({ type: "RefreshControl", testID: "app-pull-refresh", refreshing: false });
    expect(list(root).onScrollBeginDrag, "the sky's scroll handlers stay").toBe(sky.onScrollBeginDrag);

    await act(async () => pull!.onRefresh());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(control(root)?.refreshing, "the pull's spinner").toBe(true);
    expect(button?.refreshing, "Settings' button spins too: one state").toBe(true);

    // A tap on Settings' Refresh while it runs joins the same refresh.
    await act(async () => button!.onRefresh());
    console.info("[app-pull-refresh:calls]", refresh.mock.calls.length);
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      run.resolve();
      await run.promise;
    });
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(control(root)?.refreshing).toBe(false);
    expect(button?.refreshing).toBe(false);

    // A later pull refreshes again.
    refresh.mockImplementation(() => Promise.resolve());
    await act(async () => control(root)!.onRefresh());
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("a failing refresh still ends the spinner", async () => {
    const refresh = vi.fn(() => Promise.reject(new Error("offline")));
    const root = await render(
      <AppRefreshProvider refresh={refresh} tint="#0f0">
        <Page />
      </AppRefreshProvider>,
    );
    await act(async () => control(root)!.onRefresh());
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(control(root)?.refreshing).toBe(false);
  });

  it("outside the provider (Badger) a list keeps only the sky's handlers and no button refresh exists", async () => {
    const root = await render(
      <>
        <Page />
        <SettingsButton />
      </>,
    );
    expect(control(root)).toBeNull();
    expect(list(root).onScrollBeginDrag).toBe(sky.onScrollBeginDrag);
    expect(button).toBeNull();
  });

  it("on a TV no list offers a pull (there is no pull gesture)", async () => {
    platform.isTV = true;
    const root = await render(
      <AppRefreshProvider refresh={() => Promise.resolve()} tint="#0f0">
        <Page />
      </AppRefreshProvider>,
    );
    expect(control(root)).toBeNull();
  });

  it("on iOS the refresh waits for the finger to lift, the sky still hears the drag", async () => {
    platform.OS = "ios";
    const refresh = vi.fn(() => Promise.resolve());
    const root = await render(
      <AppRefreshProvider refresh={refresh} tint="#0f0">
        <Page />
      </AppRefreshProvider>,
    );
    const props = list(root) as { onScrollBeginDrag: () => void; onScrollEndDrag: () => void };
    await act(async () => props.onScrollBeginDrag());
    await act(async () => control(root)!.onRefresh());
    expect(refresh, "finger still down").not.toHaveBeenCalled();
    await act(async () => (list(root) as typeof props).onScrollEndDrag());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(sky.onScrollBeginDrag).toHaveBeenCalled();
    expect(sky.onScrollEndDrag).toHaveBeenCalled();
  });
});
