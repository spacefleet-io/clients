/**
 * @test-id MOBILE-SHELL-DURABLE-STORAGE-001
 * @level unit
 * @bugfix
 * @regression-proof
 * @why On the Apple TV AsyncStorage lives in the Caches folder, which tvOS may empty at any time, so a signed-in TV
 *   asked to sign in again days later. The sign-in must survive an emptied AsyncStorage, an app that still has its
 *   session only in AsyncStorage must keep it, and a sign-out must leave nothing behind.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "ios", isTV: true }));
vi.mock("react-native", () => ({ Platform: platform }));
const memory = vi.hoisted(() => new Map<string, string>());
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => memory.get(key) ?? null,
    setItem: async (key: string, value: string) => void memory.set(key, value),
    removeItem: async (key: string) => void memory.delete(key),
  },
}));

import AsyncStorage from "@react-native-async-storage/async-storage";
import { createDurableStorage, durableStorage, type DurableStorage } from "../src/durableStorage";

const memoryKeychain = () => {
  const items = new Map<string, string>();
  return {
    items,
    getGenericPassword: vi.fn(async ({ service }: { service: string }) =>
      items.has(service) ? { password: items.get(service)! } : (false as const)
    ),
    setGenericPassword: vi.fn(async (_user: string, password: string, { service }: { service: string }) => {
      items.set(service, password);
    }),
    resetGenericPassword: vi.fn(async ({ service }: { service: string }) => {
      items.delete(service);
    }),
  };
};

let keychain = memoryKeychain();
let storage: DurableStorage;

beforeEach(() => {
  memory.clear();
  platform.isTV = true;
  keychain = memoryKeychain();
  storage = createDurableStorage({ keychain: () => keychain, asyncStorage: AsyncStorage });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("durable storage on the Apple TV @req ACCT-DEV-05 [badger-tv] [parrot-tv]", () => {
  it("keeps a value after tvOS emptied AsyncStorage", async () => {
    await storage.setItem("token", "abc");
    memory.clear();
    expect(await storage.getItem("token")).toBe("abc");
  });

  it("moves a session an older version left in AsyncStorage", async () => {
    memory.set("token", "old");
    expect(await storage.getItem("token")).toBe("old");
    expect(memory.has("token")).toBe(false);
    expect(await storage.getItem("token")).toBe("old");
  });

  it("does not let a slow move overwrite a newer value", async () => {
    memory.set("token", "old");
    const read = storage.getItem("token");
    await storage.setItem("token", "new");
    await read;
    expect(await storage.getItem("token")).toBe("new");
  });

  it("forgets both copies on removal", async () => {
    await storage.setItem("token", "abc");
    memory.set("token", "stale");
    await storage.removeItem("token");
    expect(await storage.getItem("token")).toBeNull();
    expect(memory.size + keychain.items.size).toBe(0);
  });

  it("falls back to AsyncStorage when the Keychain refuses the write, never to the older value", async () => {
    await storage.setItem("token", "old");
    keychain.setGenericPassword.mockRejectedValue(new Error("refused"));
    await storage.setItem("token", "new");
    expect(await storage.getItem("token")).toBe("new");
  });

  it("still reads the AsyncStorage copy when the Keychain cannot be read, and leaves it there", async () => {
    memory.set("token", "kept");
    keychain.getGenericPassword.mockRejectedValue(new Error("locked"));
    expect(await storage.getItem("token")).toBe("kept");
    expect(memory.get("token")).toBe("kept");
    expect(keychain.setGenericPassword).not.toHaveBeenCalled();
  });

  it("signs out even when the Keychain refuses the deletion", async () => {
    keychain.resetGenericPassword.mockRejectedValue(new Error("refused"));
    memory.set("token", "abc");
    await expect(storage.removeItem("token")).resolves.toBeUndefined();
    expect(memory.has("token")).toBe(false);
  });

  it("never touches the library key's own Keychain entry", async () => {
    await storage.setItem("sf_client_library_key", "x");
    expect([...keychain.items.keys()]).toEqual(["durable.sf_client_library_key"]);
  });
});

it("is plain AsyncStorage on phones and Android TV", async () => {
  platform.isTV = false;
  await durableStorage.setItem("token", "abc");
  expect(memory.get("token")).toBe("abc");
  expect(await durableStorage.getItem("token")).toBe("abc");
  await durableStorage.removeItem("token");
  expect(memory.size).toBe(0);
});
