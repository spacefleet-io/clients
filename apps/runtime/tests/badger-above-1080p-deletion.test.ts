/**
 * @req ACCT-PLAN-13[runtime]
 *
 * The background clean-up drives the deletion of the videos above 1080p one title at a time. It must stand down for an
 * import, a copy behind the server or the server's "not due", and never take the clean-up itself down.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibrarySnapshot } from "@space/shared/libraryTypes";
import { BadgerModule } from "../src/modules/badger";

type Internals = { tryBackgroundGc(trigger: "startup" | "interval"): Promise<void> };
const TITLES = ["a", "b", "c"].map((id) => ({ id, title: id, episodes: [] }));
const mods: BadgerModule[] = [];
let reconciled = 0;

beforeEach(() => {
  process.env.BADGER_GC_INTERVAL_MS = "0";
  reconciled = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/storage/quota/reconcile")) reconciled += 1;
      return Response.json(url.endsWith("/storage/objects/by-app") ? { keys: [], objects: [] } : { ok: true });
    })
  );
});
afterEach(() => {
  for (const mod of mods.splice(0)) mod.shutdown();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.BADGER_GC_INTERVAL_MS;
});

const sweep = async (options: { remove: (id: string) => string; current?: () => boolean; jobs?: () => number }) => {
  const asked: string[] = [];
  const mod = new BadgerModule({ countUnfinishedEngineJobs: async () => options.jobs?.() ?? 0 });
  mods.push(mod);
  mod.setBackendToken("tok-gc-123456");
  vi.spyOn(mod.libraryDbService, "syncToServerHead").mockResolvedValue(true);
  vi.spyOn(mod.libraryDbService, "getSnapshot").mockReturnValue({ mediaDetails: [] } as unknown as LibrarySnapshot);
  vi.spyOn(mod.libraryDbService, "call").mockImplementation(async (method, args = []) => {
    if (method === "getTitlesAbove1080p") return TITLES;
    if (method === "catchUp") return options.current?.() ?? true;
    if (method !== "deleteVersionsAbove1080p") throw new Error(`unexpected call ${method}`);
    asked.push(String(args[0]));
    return options.remove(String(args[0]));
  });
  await (mod as unknown as Internals).tryBackgroundGc("interval");
  console.info("[badger-above-1080p-deletion]", JSON.stringify({ asked, reconciled }));
  return asked;
};

it("goes through every title, past one whose pieces cannot be read", async () => {
  expect(await sweep({ remove: (id) => (id === "a" ? "unreadable" : "deleted") })).toEqual(["a", "b", "c"]);
});

it("stops at the first title when the server does not ask for it", async () => {
  expect(await sweep({ remove: () => "not-due" })).toEqual(["a"]);
});

it("stops for a copy behind the server and for an import that started meanwhile", async () => {
  expect(await sweep({ remove: () => "deleted", current: () => false })).toEqual([]);
  let importing = false;
  const remove = () => {
    importing = true;
    return "deleted";
  };
  expect(await sweep({ remove, jobs: () => (importing ? 1 : 0) })).toEqual(["a"]);
});

it("finishes the clean-up when a deletion fails", async () => {
  const asked = await sweep({
    remove: () => {
      throw new Error("storage down");
    },
  });
  expect(asked).toEqual(["a"]);
  expect(reconciled).toBe(1);
});
