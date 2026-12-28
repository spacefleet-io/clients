/**
 * @req ACCT-SCALE-01[runtime]
 *
 * The desktop runtime tells the server whether the library holds videos above 1080p, so the automatic plan stays on
 * Standard under them. A wrong "no" would move the account down: an import under way or a copy behind the server waits.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ABOVE_1080P_REPORT_DELAY_MS, ABOVE_1080P_REPORT_INTERVAL_MS } from "@space/shared/above1080pReport";
import { BadgerModule } from "../src/modules/badger";

let mod: BadgerModule;
let published: string[];
const world = { autoScale: {} as object | null, titles: [] as object[], current: true, jobs: 0 };
const sent: unknown[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  process.env.BADGER_GC_INTERVAL_MS = "0";
  Object.assign(world, { autoScale: {}, titles: [], current: true, jobs: 0 });
  sent.length = 0;
  published = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url.endsWith("/billing/status")) return Response.json({ autoScale: world.autoScale });
      if (!request.url.endsWith("/billing/auto-scale/above-1080p")) throw new Error(`unexpected ${request.url}`);
      sent.push(await request.json());
      return Response.json({ kept: true });
    })
  );
  mod = new BadgerModule({ countUnfinishedEngineJobs: async () => world.jobs });
  mod.setBackendToken("tok-report-123456");
  let publish: ((channel: string, event: string, payload: Record<string, unknown>) => void) | null = null;
  vi.spyOn(mod.libraryDbService, "setEventPublisher").mockImplementation((next) => void (publish = next as typeof publish));
  vi.spyOn(mod.libraryDbService, "call").mockImplementation(async (method) => {
    if (method === "catchUp") return world.current;
    if (method === "getTitlesAbove1080p") return world.titles;
    throw new Error(`unexpected call ${method}`);
  });
  mod.setEventPublisher(((_channel: string, event: string) => void published.push(event)) as never);
  libraryChanged = () => publish?.("library", "library.updated", { version: 1 });
});
let libraryChanged: () => void;
afterEach(async () => {
  await mod.shutdown();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.BADGER_GC_INTERVAL_MS;
});

it("answers after the library changed, with yes then no", async () => {
  world.titles = [{ id: "dune", title: "Dune", episodes: [] }];
  libraryChanged();
  await vi.advanceTimersByTimeAsync(ABOVE_1080P_REPORT_DELAY_MS);
  world.titles = [];
  libraryChanged();
  await vi.advanceTimersByTimeAsync(ABOVE_1080P_REPORT_INTERVAL_MS);
  expect(sent).toEqual([{ stored: true }, { stored: false }]);
});

it("does not say no during an import or from a copy behind the server", async () => {
  world.jobs = 1;
  libraryChanged();
  await vi.advanceTimersByTimeAsync(ABOVE_1080P_REPORT_DELAY_MS);
  world.jobs = 0;
  world.current = false;
  await vi.advanceTimersByTimeAsync(ABOVE_1080P_REPORT_INTERVAL_MS);
  expect(sent).toEqual([]);
  world.current = true;
  await vi.advanceTimersByTimeAsync(ABOVE_1080P_REPORT_INTERVAL_MS);
  expect(sent).toEqual([{ stored: false }]);
});

it("sends nothing while the automatic plan is off", async () => {
  world.autoScale = null;
  libraryChanged();
  await vi.advanceTimersByTimeAsync(ABOVE_1080P_REPORT_INTERVAL_MS * 2);
  expect(sent).toEqual([]);
  expect(mod.libraryDbService.call).not.toHaveBeenCalled();
});
