/**
 * @test-id MOBILE-AUTH-REFRESH-STABLE-001
 * @level unit
 * @bugfix @regression-proof
 * @req ACCT-UNPAID-03[badger-mobile]
 * @why The player re-reads the account once when a video fails to open (`useEffect(() => { if (openFailed) void
 *   refresh(); }, [openFailed, refresh])`). `refresh` used to depend on `logout`, which depended on `user`, so every
 *   `/auth/me` answer (a fresh user object) gave `refresh` a new identity and re-ran that effect: prod Loki on
 *   2026-12-09 saw ~600 `GET /auth/me` a minute from `badger/ios/1.0`, the session hit its rate limit and the player
 *   stuck on "Storage gateway unavailable". `refresh` and `logout` must keep their identity across user refreshes.
 *
 * Mounts the real AuthProvider with react-test-renderer; `getMe` answers a new user object on every call.
 */
import React, { useEffect } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type * as SharedApi from "@space/shared/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth, type AuthContextValue } from "../src/store/auth";

type TestUser = { id: string; email: string; displayName: string };

const SUITE = "[auth-refresh-stable]";
// Past this many calls the mock stops answering, so the old loop ends instead of hanging the test.
const CALL_CAP = 50;

const ctl = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  meCalls: 0,
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => ctl.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      ctl.storage.set(key, value);
    },
    removeItem: async (key: string) => {
      ctl.storage.delete(key);
    },
  },
}));
vi.mock("@space/mobile-shell/sibling", () => ({ publishSiblingStatus: async () => undefined }));
vi.mock("../src/lib/libraryDb", () => ({ LibraryDb: { clearLocalCache: async () => undefined } }));
vi.mock("../src/lib/assets", () => ({ clearAssetUrlCache: () => undefined }));
vi.mock("../src/lib/pairing/deviceWatch", () => ({ forgetKnownSessions: async () => undefined }));
vi.mock("../src/lib/onboarding", () => ({
  clearLibraryKey: async () => undefined,
  keptKeyOwnerStore: { read: async () => null, write: async () => undefined, forget: async () => undefined },
}));
vi.mock("@space/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedApi>();
  return {
    ...actual,
    getMe: async () => {
      ctl.meCalls += 1;
      if (ctl.meCalls > CALL_CAP) return new Promise<never>(() => undefined);
      // A new object every time, as a real `/auth/me` answer is.
      return { user: { id: "u1", email: "ada@example.com", displayName: "Ada" } satisfies TestUser };
    },
    logout: async () => undefined,
  };
});

const flush = async () => {
  for (let i = 0; i < 40; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

let renderer: ReactTestRenderer | null = null;
let auth: AuthContextValue | null = null;
const refreshIdentities = new Set<unknown>();
const logoutIdentities = new Set<unknown>();
let effectRuns = 0;

// The player's shape: re-read the account whenever the effect runs with a (new) `refresh`.
const FailedOpenConsumer = () => {
  auth = useAuth();
  const { refresh, logout } = auth;
  refreshIdentities.add(refresh);
  logoutIdentities.add(logout);
  useEffect(() => {
    effectRuns += 1;
    void refresh();
  }, [refresh]);
  return null;
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ctl.storage.clear();
  ctl.meCalls = 0;
  auth = null;
  refreshIdentities.clear();
  logoutIdentities.clear();
  effectRuns = 0;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
});

describe("a consumer effect keyed on refresh re-reads the account once", () => {
  it("does not loop /auth/me when every answer is a new user object", async () => {
    ctl.storage.set("sf_auth_token", "saved-token");
    ctl.storage.set("sf_auth_user", JSON.stringify({ id: "u1", email: "ada@example.com", displayName: "Ada" }));
    console.info(SUITE, "phase: mount");
    await act(async () => {
      renderer = create(React.createElement(AuthProvider, null, React.createElement(FailedOpenConsumer)));
    });
    await flush();
    console.info(SUITE, "phase: settled", {
      meCalls: ctl.meCalls,
      effectRuns,
      refreshIdentities: refreshIdentities.size,
      logoutIdentities: logoutIdentities.size,
      token: auth?.token ?? null,
      user: auth?.user ?? null,
    });

    expect(auth?.token).toBe("saved-token");
    // The startup check, plus one refresh: the first effect run had no token yet (a no-op), the second has one.
    expect(ctl.meCalls).toBe(2);
    expect(effectRuns).toBe(2);
    // Identity changes only with the token (null -> saved-token), never with a refreshed user.
    expect(refreshIdentities.size).toBe(2);
    expect(logoutIdentities.size).toBe(2);
  });
});
