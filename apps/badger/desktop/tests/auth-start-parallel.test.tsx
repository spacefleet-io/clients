// @vitest-environment jsdom
/**
 * PERF-TIME-01: at start the version check and the account check go out together, so a slow version check does not
 * delay the account's.
 * @req LIB-LOAD-01[badger-desktop]: a saved session opens the app before either answered, and the library waits for both
 * before it opens for changes (a build the server refuses must not write). A session the server refuses is signed out.
 * @req OFFL-NET-01[badger-desktop]: a server that stays silent stops holding the app, and its late answer still counts.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, LAUNCH_REQUEST_TIMEOUT_MS } from "@space/shared/api";
import { resetClientStorage } from "@/lib/clientReset";
import { AuthProvider, useAuth, type AuthContextValue } from "../src/renderer/src/auth";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "auth-start-parallel";
const order = vi.hoisted(() => [] as string[]);
const api = vi.hoisted(() => ({
  getMe: vi.fn(),
  updateSettings: vi.fn(async () => ({ user: {} })),
  getSystemContract: vi.fn(),
  getSystemContractIssue: vi.fn((contract: unknown) => (contract === "too-old" ? "update_required" : null)),
  login: vi.fn(),
  logout: vi.fn(async () => undefined),
  setApiBaseUrl: vi.fn(),
}));

vi.mock("../src/renderer/src/api", () => api);
vi.mock("@space/desktop-shell/services/runtime-status", () => ({ useRuntimeInstanceId: () => 1 }));
vi.mock("@/lib/clientReset", () => ({ resetClientStorage: vi.fn(async () => undefined) }));
vi.mock("@/lib/routePersistence", () => ({ clearLastAuthenticatedRoute: vi.fn() }));
vi.mock("@/lib/metadataTickets", () => ({
  setMetadataUrlOverride: vi.fn(),
  startMetadataTicketsAfterKeyStep: vi.fn(() => () => undefined),
  stopMetadataTickets: vi.fn(async () => undefined),
}));
vi.mock("@/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { rendererLogger: { child: () => log, ...log } };
});

describe("AuthProvider start", () => {
  let root: Root | null = null;
  let auth: AuthContextValue | null = null;
  let answerContract: (value: unknown) => void = () => undefined;

  const Capture = () => {
    auth = useAuth();
    return null;
  };
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  const mount = async () => {
    root = createRoot(document.createElement("div"));
    await act(async () => root?.render(<AuthProvider><Capture /></AuthProvider>));
    await settle();
  };

  beforeEach(() => {
    localStorage.clear();
    order.length = 0;
    api.setApiBaseUrl.mockImplementation(() => void order.push("host"));
    api.getSystemContract.mockImplementation(() => {
      order.push("contract");
      return new Promise((resolve) => (answerContract = resolve));
    });
    api.getMe.mockImplementation(async () => {
      order.push("me");
      return { user: { id: "u1", email: "a@b.c" } };
    });
    (window as unknown as { sf?: unknown }).sf = { apiHost: { get: async () => ({ apiBaseUrl: "http://api.test" }) } };
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    auth = null;
    (window as unknown as { sf?: unknown }).sf = undefined;
  });

  it("asks for the account while the version check is still out, on the configured server", async () => {
    localStorage.setItem("sf_client_token", "tok-1");
    await mount();
    console.info(`[${SUITE}:pending] order=${order.join(",")} loading=${auth?.loading} user=${auth?.user?.id}`);
    expect(order[0]).toBe("host");
    expect(api.getMe).toHaveBeenCalledWith("tok-1");
    expect(auth?.loading).toBe(true);

    await act(async () => answerContract("too-old"));
    await settle();
    expect(auth?.loading).toBe(false);
    expect(auth?.user?.id).toBe("u1");
    expect(auth?.systemIssue).toBe("update_required");
  });

  describe("with a saved session", () => {
    const REFUSED = new ApiError(401, { error: "unauthorized" });
    let answerMe: { resolve: (value: unknown) => void; reject: (error: unknown) => void };

    beforeEach(() => {
      localStorage.setItem("sf_client_token", "tok-1");
      localStorage.setItem("sf_client_user", JSON.stringify({ id: "u1", email: "saved@b.c" }));
      api.getMe.mockImplementation(() => new Promise((resolve, reject) => (answerMe = { resolve, reject })));
    });

    it("opens the app at once and lets the library open for changes after both answers", async () => {
      await mount();
      expect([auth?.loading, auth?.user?.email]).toEqual([false, "saved@b.c"]);
      const stands = vi.fn();
      void auth?.sessionStands("tok-1").then(stands);
      await act(async () => answerMe.resolve({ user: { id: "u1", email: "fresh@b.c" } }));
      await settle();
      expect(stands).not.toHaveBeenCalled();
      await act(async () => answerContract("too-old"));
      await settle();
      console.info(`[${SUITE}:saved] stands=${JSON.stringify(stands.mock.calls)} issue=${auth?.systemIssue}`);
      expect(stands).toHaveBeenCalledWith(true);
      expect([auth?.user?.email, auth?.systemIssue]).toEqual(["fresh@b.c", "update_required"]);
    });

    it("signs out a session the server refuses, without erasing this computer's library", async () => {
      await mount();
      const stands = auth?.sessionStands("tok-1");
      // The library's own request is refused first: it must not start the sign-out that clears the storage.
      const libraryRefusal = auth?.logout("sessionRejected");
      await settle();
      expect(auth?.token).toBe("tok-1");
      await act(async () => {
        answerMe.reject(REFUSED);
        answerContract(null);
      });
      await settle();
      expect([auth?.token, auth?.loading]).toEqual([null, true]);
      await act(async () => answerContract(null));
      await settle();
      expect(auth?.loading).toBe(false);
      await act(async () => void (await libraryRefusal));
      expect(await stands).toBe(false);
      expect([auth?.token, auth?.user]).toEqual([null, null]);
      expect(localStorage.getItem("sf_client_token")).toBeNull();
      expect(resetClientStorage).not.toHaveBeenCalled();
    });
  });

  describe("when the window gets the focus back", () => {
    const focus = async () => {
      await act(async () => void window.dispatchEvent(new Event("focus")));
      await settle();
    };
    const start = async () => {
      localStorage.setItem("sf_client_token", "tok-1");
      await mount();
      await act(async () => answerContract(null));
      await settle();
    };

    it("@req ACCT-PLAN-19[badger-desktop] shows a request made or cancelled on the website", async () => {
      await start();
      const blocked = { id: "u1", email: "a@b.c", uploadBlock: "guarantee_withdrawal_pending" };
      api.getMe.mockImplementation(async () => ({ user: { ...blocked } }));
      await focus();
      expect(auth?.user?.uploadBlock).toBe("guarantee_withdrawal_pending");
      // Still blocked: a new user object, so the sign reads the request's date again.
      const first = auth?.user;
      await focus();
      expect(auth?.user).not.toBe(first);
      api.getMe.mockImplementation(async () => ({ user: { id: "u1", email: "a@b.c", uploadBlock: null } }));
      await focus();
      expect(auth?.user?.uploadBlock).toBeNull();
      const kept = auth?.user;
      await focus();
      expect(auth?.user).toBe(kept);
    });

    it("never signs out on a refused or failed answer", async () => {
      await start();
      for (const error of [new ApiError(401, { error: "unauthorized" }), new Error("offline")]) {
        api.getMe.mockImplementation(async () => Promise.reject(error));
        await focus();
        expect([auth?.token, auth?.user?.id]).toEqual(["tok-1", "u1"]);
      }
    });

    it("drops an answer older than a change made in the app", async () => {
      await start();
      const { promise, resolve: answer } = Promise.withResolvers<unknown>();
      api.getMe.mockImplementation(() => promise);
      await focus();
      await act(async () => auth?.setUser({ ...auth.user!, displayName: "New name" }));
      await act(async () => answer({ user: { id: "u1", email: "a@b.c", displayName: "Old name" } }));
      await settle();
      expect(auth?.user?.displayName).toBe("New name");
    });
  });

  describe("on a server that accepts and never answers", () => {
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const mountSilent = async () => {
      vi.useFakeTimers();
      root = createRoot(document.createElement("div"));
      await act(async () => root?.render(<AuthProvider><Capture /></AuthProvider>));
      await pass(LAUNCH_REQUEST_TIMEOUT_MS - 1);
    };
    let account: PromiseWithResolvers<unknown>;
    beforeEach(() => {
      vi.mocked(resetClientStorage).mockClear();
      account = Promise.withResolvers();
      api.getMe.mockImplementation(() => account.promise);
    });
    afterEach(() => void vi.useRealTimers());
    const savedSession = () => {
      localStorage.setItem("sf_client_token", "tok-1");
      localStorage.setItem("sf_client_user", JSON.stringify({ id: "u1", email: "saved@b.c" }));
    };

    it("lets the library open after the limit, and takes the late answers", async () => {
      savedSession();
      await mountSilent();
      const stands = vi.fn();
      void auth?.sessionStands("tok-1").then(stands);
      await pass(0);
      expect(stands).not.toHaveBeenCalled();
      await pass(1);
      expect(stands).toHaveBeenCalledWith(true);
      expect([auth?.token, auth?.user?.email]).toEqual(["tok-1", "saved@b.c"]);

      account.resolve({ user: { id: "u1", email: "fresh@b.c" } });
      answerContract("too-old");
      await pass(0);
      expect([auth?.user?.email, auth?.systemIssue]).toEqual(["fresh@b.c", "update_required"]);
    });

    it("signs out on a late refusal, whoever hears it first, without erasing this computer's library", async () => {
      for (const first of ["account check", "library"]) {
        savedSession();
        account = Promise.withResolvers();
        await mountSilent();
        await pass(1);
        if (first === "library") await act(async () => void (await auth?.logout("sessionRejected")));
        else account.reject(new ApiError(401, { error: "unauthorized" }));
        await pass(0);
        console.info(`[${SUITE}:late-refusal] first=${first} token=${auth?.token}`);
        expect([auth?.token, auth?.user, localStorage.getItem("sf_client_token")]).toEqual([null, null, null]);
        expect(await auth?.sessionStands("tok-1")).toBe(false);
        expect(resetClientStorage).not.toHaveBeenCalled();
        act(() => root?.unmount());
      }
    });

    it("keeps a change made in the app over an older late answer", async () => {
      savedSession();
      await mountSilent();
      await pass(1);
      await act(async () => auth?.setUser({ ...auth.user!, displayName: "New name" }));
      account.resolve({ user: { id: "u1", email: "saved@b.c", displayName: "Old name" } });
      await pass(0);
      expect(auth?.user?.displayName).toBe("New name");
    });

    it("shows the sign-in to someone signed out", async () => {
      await mountSilent();
      expect(auth?.loading).toBe(true);
      await pass(1);
      expect(auth?.loading).toBe(false);
    });
  });

  it("signed out: waits for the version check and asks for no account", async () => {
    api.getMe.mockClear();
    await mount();
    expect(auth?.loading).toBe(true);
    await act(async () => answerContract(null));
    await settle();
    expect(auth?.loading).toBe(false);
    expect(api.getMe).not.toHaveBeenCalled();
  });
});
