/**
 * @test-id MOBILE-SHELL-LIBRARY-FOLLOW-001
 * @level unit
 * @req PAR-SYNC-01[parrot]
 * @req DODO-LIB-04[dodo]
 * @why A phone app follows its library only while it is in front, and connects again when it comes back, which is how it
 *   catches up; a sign-out leaves nothing running.
 * @covers packages/mobile-shell/src/phone-app/library-follow.ts
 */
import { beforeEach, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ currentState: "active", listeners: new Set<(state: string) => void>(), streams: 0 }));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return app.currentState;
    },
    addEventListener: (_type: string, listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
vi.mock("@space/shared/libraryStream", () => ({
  followLibrarySnapshots: () => {
    app.streams += 1;
    return () => (app.streams -= 1);
  },
}));

import { followLibraryInFront } from "../src/phone-app/library-follow";

const go = (state: string) => {
  app.currentState = state;
  for (const listener of app.listeners) listener(state);
};
const follow = () => followLibraryInFront({ apiBaseUrl: "http://api.test", token: "t", appId: "dodo", onSnapshot: () => undefined });

beforeEach(() => Object.assign(app, { currentState: "active", streams: 0 }));

it("holds one stream in front, none in the background, and none once stopped", () => {
  const stop = follow();
  expect(app.streams).toBe(1);
  go("inactive");
  go("active");
  expect(app.streams).toBe(1);
  go("background");
  expect(app.streams).toBe(0);
  go("active");
  expect(app.streams).toBe(1);
  stop();
  go("active");
  expect(app.streams).toBe(0);
});

it("waits for the front when it starts in the background", () => {
  app.currentState = "background";
  const stop = follow();
  expect(app.streams).toBe(0);
  go("active");
  expect(app.streams).toBe(1);
  stop();
});
