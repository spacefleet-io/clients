/**
 * @test-id SHARED-STORAGE-LEFTOVERS-001
 * @level unit
 * @req STOR-PLACE-06[parrot]
 * @req STOR-PLACE-06[dodo]
 * @why Every app deletes its leftovers through this: it must take nothing a book or song still uses, nothing of an upload
 *   seen this week, and nothing at all when the library at hand is not proven to be the current one.
 * @covers packages/shared/src/storageLeftovers.ts
 */
import { describe, expect, it, vi } from "vitest";
import { deleteStorageLeftovers } from "../src/storageLeftovers";
import { buildMediaObjectKey } from "../src/storagePlacement";

const NOW = Date.parse("2026-12-31T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();
const IN_LIBRARY = "11111111-1111-4111-8111-111111111111";
const CUT_SHORT = "22222222-2222-4222-8222-222222222222";
const RUNNING = "33333333-3333-4333-8333-333333333333";
const used = buildMediaObjectKey(IN_LIBRARY, "0");
const leftover = buildMediaObjectKey(CUT_SHORT, "0");
const stored = [
  { key: used, updatedAt: daysAgo(30) },
  { key: leftover, updatedAt: daysAgo(8) },
  { key: buildMediaObjectKey(RUNNING, "0"), updatedAt: daysAgo(9) },
  { key: buildMediaObjectKey(RUNNING, "1"), updatedAt: daysAgo(1) },
  { key: "library/chunks/abc", updatedAt: daysAgo(30) },
];

describe("SHARED-STORAGE-LEFTOVERS-001 deleting an app's leftovers", () => {
  it("deletes the old pieces nothing uses, judged by a library read after the listing", async () => {
    const steps: string[] = [];
    const remove = vi.fn(async (keys: string[]) => void steps.push(`remove ${keys.length}`));
    const report = await deleteStorageLeftovers({
      listStored: async () => (steps.push("list"), stored),
      keysInUse: async () => (steps.push("library"), new Set([used])),
      remove,
      now: () => NOW,
    });
    expect(steps).toEqual(["list", "library", "remove 1"]);
    expect(remove).toHaveBeenCalledWith([leftover]);
    expect(report).toEqual({ stored: 5, deleted: 1, protectedCount: 2 });
  });

  it("deletes nothing when the library is not proven current, or cannot be read", async () => {
    const remove = vi.fn(async () => {});
    const judge = (keysInUse: () => Promise<Set<string> | null>) => deleteStorageLeftovers({ listStored: async () => stored, keysInUse, remove, now: () => NOW });
    expect(await judge(async () => null)).toBeNull();
    await expect(judge(() => Promise.reject(new Error("no answer")))).rejects.toThrow("no answer");
    expect(remove).not.toHaveBeenCalled();
  });
});
