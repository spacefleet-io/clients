// @vitest-environment jsdom
/**
 * PERF-TIME-01: at start the version check and the account check go out together, so a slow version check does not
 * delay the account's.
 * @req LIB-LOAD-01[badger-desktop]: a saved session opens the app before either answered, and the library waits for both
 * before it opens for changes (a build the server refuses must not write). A session the server refuses is signed out.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@space/shared/api";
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
