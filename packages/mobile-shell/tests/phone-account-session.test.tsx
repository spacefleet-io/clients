/**
 * @test-id MOBILE-SHELL-PHONE-ACCOUNT-SESSION-001
 * @level unit
 * @req UX-KEY-01
 * @req ACCT-PAIR-05
 * @why Parrot's and Dodo's phones share one account session. An app's work must stop before its library is deleted, a
 *   Sign out takes the library key with it, a session the server refused keeps the key for its own account only, and
 *   two apps never read each other's saved sign-in. The real session hook and stores run over an in-memory phone.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";

const phone = vi.hoisted(() => ({
  files: new Map<string, string>(),
  keychain: new Map<string, string>(),
  listeners: new Set<(status: string) => void>(),
  metaAskedFor: [] as string[],
  /** What the server holds for the account: `erased` once another device wiped every library. */
  erased: false,
}));

vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: (status: string) => void) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
  NativeModules: {},
  Platform: { OS: "android", isTV: false, constants: { Model: "Pixel 8" } },
}));
vi.mock("react-native-keychain", () => ({
  getGenericPassword: async ({ service }: { service: string }) => (phone.keychain.has(service) ? { password: phone.keychain.get(service) } : false),
  setGenericPassword: async (_user: string, value: string, { service }: { service: string }) => void phone.keychain.set(service, value),
  resetGenericPassword: async ({ service }: { service: string }) => void phone.keychain.delete(service),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => phone.files.get(key) ?? null,
    setItem: async (key: string, value: string) => void phone.files.set(key, value),
    removeItem: async (key: string) => void phone.files.delete(key),
  },
}));
vi.mock("../src/AccountLanguagePrompt", () => ({ askAccountLanguage: async () => null }));
vi.mock("../src/libraryEnvelope", () => ({ decryptBase64ToBytes: async () => new Uint8Array() }));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  logout: async () => undefined,
  getMe: async () => ({ user: { id: "u1", email: "a@b.c", preferences: {} } }),
  getLibraryMetaForLaunch: async (_token: string, app: string) => {
    phone.metaAskedFor.push(app);
    if (!phone.erased) throw new Error("offline");
    return { exists: false, keyProbe: null };
  },
}));

import { usePhoneAccountSession } from "../src/phone-app/account-session";
import { createPhoneAppStores } from "../src/phone-app/stores";

type Account = ReturnType<typeof usePhoneAccountSession>;
const USER = { token: "tok", user: { id: "u1", email: "a@b.c", emailVerified: true } };
const OTHER = { token: "tok2", user: { id: "u2", email: "d@e.f", emailVerified: true } };
const stores = createPhoneAppStores("dodo");
const profileStore = { startSession: vi.fn(async () => undefined), refresh: vi.fn(async () => undefined), endSession: async () => undefined, attachLibrary: () => undefined };
const accountLanguage = { reconcileAfterSignIn: async () => undefined, applyAccountLanguage: async () => undefined, forgetAccountLanguage: async () => undefined };

let steps: string[] = [];
let account: Account;
let renderer: ReactTestRenderer | null = null;
const Probe = () => {
  account = usePhoneAccountSession({
    app: "dodo",
    stores,
    profileStore,
    accountLanguage,
    work: {
      stopWork: async (why) => {
        await Promise.resolve();
        steps.push(`stopped:${why}`);
      },
      removeLibrary: async () => void steps.push("removed"),
      resetLibraryState: () => void steps.push("reset"),
    },
  });
  return null;
};
const settle = async (run: () => unknown = () => undefined) => {
  await act(async () => {
    await run();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};
const start = async () => {
  await settle(() => void renderer?.unmount());
  await settle(() => void (renderer = create(<Probe />)));
};
const state = () => ({ booting: account.booting, user: account.session?.user.id ?? null, key: account.libraryKey, notice: account.signInNotice });
const foreground = () => settle(() => phone.listeners.forEach((listener) => listener("active")));

beforeEach(async () => {
  phone.files.clear();
  phone.keychain.clear();
  phone.metaAskedFor = [];
  phone.erased = false;
  steps = [];
  profileStore.refresh.mockClear();
  await start();
  await settle(() => account.signIn(USER));
  await settle(() => account.saveLibraryKey("key-1"));
});
afterEach(async () => {
  await settle(() => void renderer?.unmount());
  renderer = null;
});

describe("the account session every phone app shares", () => {
  it("opens signed in with its key after a restart, and another app on the phone finds no sign-in", async () => {
    await start();
    expect(state()).toEqual({ booting: false, user: "u1", key: "key-1", notice: null });
    expect(await createPhoneAppStores("parrot").sessionStore.read()).toBeNull();
  });

  it("a Sign out stops the app's work, then deletes the library and the key", async () => {
    await settle(() => account.signOut());
    expect(steps).toEqual(["stopped:signOut", "removed", "reset"]);
    await start();
    expect(state()).toEqual({ booting: false, user: null, key: null, notice: null });
    await settle(() => account.signIn(USER));
    expect(state()).toMatchObject({ user: "u1", key: null });
  });

  it("a refused session says so and gives the key back to its own account only", async () => {
    await settle(() => account.rejectSession());
    expect(state()).toEqual({ booting: false, user: null, key: null, notice: "sessionRejected" });
    await settle(() => account.signIn(USER));
    expect(state()).toEqual({ booting: false, user: "u1", key: "key-1", notice: null });

    await settle(() => account.rejectSession());
    await settle(() => account.signIn(OTHER));
    expect(state()).toMatchObject({ user: "u2", key: null });
  });

  it("back in front it reads the profiles again, and forgets a key whose libraries were erased elsewhere, staying signed in", async () => {
    await foreground();
    expect(profileStore.refresh).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ user: "u1", key: "key-1" });

    phone.erased = true;
    await foreground();
    expect(phone.metaAskedFor.every((app) => app === "dodo")).toBe(true);
    expect(steps).toEqual(["stopped:keyForgotten", "removed", "reset"]);
    expect(state()).toMatchObject({ user: "u1", key: null });
  });
});
