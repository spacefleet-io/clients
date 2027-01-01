/**
 * @req ACCT-PROF-03[badger-desktop]
 * @req LIB-LANG-03[badger-desktop]
 * @test-id DESKTOP-TITLE-SETS-PASS-001..007
 * @level unit
 *
 * Why: the desktop runs the shared title-sets fill (`fillTitleSets`) in the background after the library opens and
 * whenever the account option or the account language changes. It must hand the fill the open library (settings rows
 * only, no media-row write), the account language and option, the ticket floor and the artwork copy, never start before
 * its delay, stop between titles when a newer run replaces it, and re-read the library only after settings changed.
 * It must also never run on a copy that has not caught up with the server since open: its writes are last-writer-wins
 * rows, so a fill on a stale copy would write over newer choices other devices made (LIB-LANG-03).
 */
import type { FillTitleSetsResult } from "@space/metadata-client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LOG = "[title-sets-pass]";

const { fillMock } = vi.hoisted(() => ({ fillMock: vi.fn() }));
vi.mock("@space/metadata-client", () => ({ fillTitleSets: fillMock }));

import {
  createTitleSetsRunner,
  startTitleSetsFill,
  TITLE_SETS_CATCH_UP_RETRY_MS,
  TITLE_SETS_START_DELAY_MS,
  type TitleSetsPassInputs,
  type TitleSetsRunnerInputs,
} from "@/lib/titleSetsPass";

const fakeInputs = (overrides: Partial<TitleSetsPassInputs> = {}) => {
  const settings = new Map<string, string>([["title_sets_v2:m1", "{}"]]);
  const sleeps: number[] = [];
  const db = {
    listMedia: vi.fn(async () => [{ id: "m1" }] as never),
    getSetting: vi.fn(async (key: string) => (settings.has(key) ? { value: settings.get(key)! } : null)),
    setSetting: vi.fn(async (key: string, value: string) => void settings.set(key, value)),
  };
  const inputs: TitleSetsPassInputs = {
    db,
    details: vi.fn(),
    accountLanguage: "fr",
    titleLanguage: "app",
    legacyLibraryLanguage: "auto",
    ticketsLeft: vi.fn(async () => 50),
    ticketFloor: 20,
    uploadArtwork: vi.fn(async () => ({ status: "ok" as const, key: "asset:k" })),
    onChanged: vi.fn(async () => undefined),
    catchUp: vi.fn(async () => undefined),
    sleep: async (ms: number) => void sleeps.push(ms),
    ...overrides,
  };
  return { inputs, db, settings, sleeps };
};

const result = (setsWritten: number, editsWritten = 0, notesCleared = 0) => ({
  checked: 1,
  lookups: 1,
  uploads: 0,
  setsWritten,
  editsWritten,
  notesCleared,
  failed: 0,
  stopped: false,
});

beforeEach(() => {
  fillMock.mockReset();
});

describe("the desktop's title-sets fill (ACCT-PROF-03, LIB-LANG-03)", () => {
  it("DESKTOP-TITLE-SETS-PASS-001: waits its start delay, then hands the fill the open library, the account language and the option", async () => {
    fillMock.mockResolvedValue(result(0));
    const { inputs, settings, sleeps } = fakeInputs();
    const outcome = await startTitleSetsFill(inputs).done;
    const deps = fillMock.mock.calls[0]?.[0];
    console.info(`${LOG}:001 sleeps=${JSON.stringify(sleeps)} deps=${JSON.stringify(Object.keys(deps ?? {}))} outcome=${JSON.stringify(outcome)}`);
    expect(sleeps[0]).toBe(TITLE_SETS_START_DELAY_MS);
    expect(deps.accountLanguage).toBe("fr");
    expect(deps.titleLanguage).toBe("app");
    expect(deps.legacyLibraryLanguage).toBe("auto");

    // The library side reads and writes the synced settings rows; there is no media-row write path any more.
    expect(Object.keys(deps.library).sort()).toEqual(["listMedia", "read", "write"]);
    expect(deps.replaceTitleArt).toBeUndefined();
    expect(deps.onRowArtChanged).toBeUndefined();
    expect(await deps.library.read("title_sets_v2:m1")).toBe("{}");
    expect(await deps.library.read("missing")).toBeNull();
    await deps.library.write("title_edit_v2:m2", "{\"v\":1}");
    expect(settings.get("title_edit_v2:m2")).toBe("{\"v\":1}");
    expect(await deps.library.listMedia()).toEqual([{ id: "m1" }]);

    // Tickets: the fill spends only above the app's floor.
    expect(await deps.canSpend()).toBe(true);
    vi.mocked(inputs.ticketsLeft).mockResolvedValue(20);
    expect(await deps.canSpend()).toBe(false);
    expect(deps.uploadArtwork).toBe(inputs.uploadArtwork);
    expect(deps.shouldYield()).toBe(false);
    expect(inputs.onChanged, "nothing changed: no re-read").not.toHaveBeenCalled();
  });

  it("DESKTOP-TITLE-SETS-PASS-002: re-reads the library once after a run that wrote sets", async () => {
    fillMock.mockResolvedValue(result(2, 1));
    const { inputs } = fakeInputs();
    await startTitleSetsFill(inputs).done;
    console.info(`${LOG}:002 onChanged calls=${vi.mocked(inputs.onChanged).mock.calls.length}`);
    expect(inputs.onChanged).toHaveBeenCalledTimes(1);
  });

  it("DESKTOP-TITLE-SETS-PASS-003: clearing old title notes alone is a change worth re-reading", async () => {
    fillMock.mockResolvedValue(result(0, 0, 4));
    const { inputs } = fakeInputs();
    await startTitleSetsFill(inputs).done;
    expect(inputs.onChanged).toHaveBeenCalledTimes(1);
  });

  it("DESKTOP-TITLE-SETS-PASS-004: stopped before its delay ends, it never starts; stopped during, it yields", async () => {
    fillMock.mockResolvedValue(result(0));
    const early = fakeInputs();
    const gate = Promise.withResolvers<void>();
    const pass = startTitleSetsFill({ ...early.inputs, sleep: () => gate.promise });
    pass.stop();
    gate.resolve();
    expect(await pass.done).toBeNull();
    expect(fillMock).not.toHaveBeenCalled();

    let yielded: boolean | null = null;
    const later = fakeInputs();
    const running = startTitleSetsFill(later.inputs);
    fillMock.mockImplementation(async (deps: { shouldYield: () => boolean }) => {
      running.stop();
      yielded = deps.shouldYield();
      return result(0);
    });
    await running.done;
    console.info(`${LOG}:004 yielded=${yielded}`);
    expect(yielded).toBe(true);
  });

  it("DESKTOP-TITLE-SETS-PASS-005: a failing run is logged and resolves to null (the titles shown stay)", async () => {
    fillMock.mockRejectedValue(new Error("offline"));
    const { inputs } = fakeInputs();
    const outcome = await startTitleSetsFill(inputs).done;
    console.info(`${LOG}:005 outcome=${outcome}`);
    expect(outcome).toBeNull();
    expect(inputs.onChanged).not.toHaveBeenCalled();
  });

  it("DESKTOP-TITLE-SETS-PASS-006: runs only once the library has caught up with the server; a failed catch-up is retried", async () => {
    const order: string[] = [];
    let attempts = 0;
    const { inputs, sleeps } = fakeInputs({
      catchUp: vi.fn(async () => {
        attempts += 1;
        order.push(`catchUp:${attempts}`);
        if (attempts === 1) throw new Error("offline");
      }),
    });
    fillMock.mockImplementation(async () => {
      order.push("fill");
      return result(0);
    });
    await startTitleSetsFill(inputs).done;
    console.info(`${LOG}:006 order=${JSON.stringify(order)} sleeps=${JSON.stringify(sleeps)}`);
    expect(order).toEqual(["catchUp:1", "catchUp:2", "fill"]);
    expect(sleeps).toEqual([TITLE_SETS_START_DELAY_MS, TITLE_SETS_CATCH_UP_RETRY_MS]);
  });

  it("DESKTOP-TITLE-SETS-PASS-007: stopped while waiting to catch up, it never fills", async () => {
    fillMock.mockResolvedValue(result(0));
    const pending = Promise.withResolvers<void>();
    const { inputs } = fakeInputs({ catchUp: vi.fn(() => pending.promise) });
    const pass = startTitleSetsFill(inputs);
    await vi.waitFor(() => expect(inputs.catchUp).toHaveBeenCalled());
    pass.stop();
    pending.resolve();
    const outcome = await pass.done;
    console.info(`${LOG}:007 outcome=${outcome} fills=${fillMock.mock.calls.length}`);
    expect(outcome).toBeNull();
    expect(fillMock).not.toHaveBeenCalled();
  });
});

describe("the desktop's title-sets runner (ACCT-PROF-03, LIB-LANG-03)", () => {
  const runnerInputs = (overrides: Partial<TitleSetsRunnerInputs> = {}) => {
    const settings = new Map<string, string>();
    const sleeps: number[] = [];
    let accountLanguage = "en";
    let titleLanguage: "app" | "original" = "original";
    const db = {
      listMedia: vi.fn(async () => [{ id: "m1" }] as never),
      getSetting: vi.fn(async (key: string) => (settings.has(key) ? { value: settings.get(key)! } : null)),
      setSetting: vi.fn(async (key: string, value: string) => void settings.set(key, value)),
    };
    const inputs: TitleSetsRunnerInputs = {
      db,
      details: vi.fn(),
      accountLanguage: () => accountLanguage,
      titleLanguage: () => titleLanguage,
      legacyLibraryLanguage: () => null,
      ticketsLeft: vi.fn(async () => 500),
      ticketFloor: 100,
      uploadArtwork: vi.fn(async () => ({ status: "ok" as const, key: "asset:k" })),
      onChanged: vi.fn(async () => undefined),
      catchUp: vi.fn(async () => undefined),
      sleep: async (ms: number) => void sleeps.push(ms),
      ...overrides,
    };
    return {
      inputs,
      db,
      sleeps,
      setAccountLanguage: (lang: string) => {
        accountLanguage = lang;
      },
      setTitleLanguage: (opt: "app" | "original") => {
        titleLanguage = opt;
      },
    };
  };

  /**
   * @req ACCT-PROF-03[badger-desktop]
   * @req LIB-LANG-03[badger-desktop]
   * @bugfix title-sets-on-import
   * @regression-proof
   */
  it("DESKTOP-TITLE-SETS-RUNNER-001: after open catch-up, import and restore trigger an immediate fill with no extra delay or catch-up", async () => {
    fillMock.mockResolvedValue(result(1));
    const { inputs, sleeps } = runnerInputs();
    const runner = createTitleSetsRunner(inputs);

    runner.request("open");
    await runner.idle();
    expect(fillMock).toHaveBeenCalledTimes(1);
    expect(inputs.catchUp).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([TITLE_SETS_START_DELAY_MS]);

    runner.request("import");
    await runner.idle();
    runner.request("restore");
    await runner.idle();
    console.info(`${LOG}:runner-001 fills=${fillMock.mock.calls.length} catchUps=${vi.mocked(inputs.catchUp).mock.calls.length} sleeps=${JSON.stringify(sleeps)}`);
    expect(fillMock).toHaveBeenCalledTimes(3);
    expect(inputs.catchUp).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([TITLE_SETS_START_DELAY_MS]);
    expect(inputs.onChanged).toHaveBeenCalledTimes(3);
  });

  /**
   * @req LIB-LANG-03[badger-desktop]
   * @bugfix title-sets-on-import
   * @regression-proof
   */
  it("DESKTOP-TITLE-SETS-RUNNER-002: an import while a pass is running queues one more pass right after it", async () => {
    const first = Promise.withResolvers<FillTitleSetsResult>();
    fillMock.mockImplementationOnce(() => first.promise).mockResolvedValueOnce(result(1));
    const { inputs } = runnerInputs();
    const runner = createTitleSetsRunner(inputs);

    runner.request("open");
    await vi.waitFor(() => expect(fillMock).toHaveBeenCalledTimes(1));
    runner.request("import");
    runner.request("import");
    first.resolve(result(0));
    await runner.idle();
    console.info(`${LOG}:runner-002 fills=${fillMock.mock.calls.length}`);
    expect(fillMock).toHaveBeenCalledTimes(2);
  });

  /**
   * @req LIB-LANG-03[badger-desktop]
   * @bugfix title-sets-on-import
   * @regression-proof
   */
  it("DESKTOP-TITLE-SETS-RUNNER-003: tickets arrival resumes a pass that stopped early, and is a no-op after a complete pass", async () => {
    fillMock
      .mockResolvedValueOnce({ ...result(0), stopped: true })
      .mockResolvedValueOnce({ ...result(1), stopped: false });
    const { inputs } = runnerInputs();
    const runner = createTitleSetsRunner(inputs);

    runner.request("open");
    await runner.idle();
    expect(fillMock).toHaveBeenCalledTimes(1);

    // Stopped for lack of tickets -> resumes when tickets land.
    runner.request("tickets");
    await runner.idle();
    expect(fillMock).toHaveBeenCalledTimes(2);

    // Last pass finished cleanly -> tickets arrival does not rescan.
    runner.request("tickets");
    await runner.idle();
    console.info(`${LOG}:runner-003 fills=${fillMock.mock.calls.length}`);
    expect(fillMock).toHaveBeenCalledTimes(2);
  });

  /**
   * @req ACCT-PROF-03[badger-desktop]
   * @req LIB-LANG-03[badger-desktop]
   * @bugfix title-sets-on-import
   * @regression-proof
   */
  it("DESKTOP-TITLE-SETS-RUNNER-004: choice change re-reads accountLanguage and titleLanguage and fills again", async () => {
    fillMock.mockResolvedValue(result(0));
    const { inputs, setAccountLanguage, setTitleLanguage } = runnerInputs();
    const runner = createTitleSetsRunner(inputs);

    runner.request("open");
    await runner.idle();
    expect(fillMock.mock.calls[0]?.[0]).toMatchObject({ accountLanguage: "en", titleLanguage: "original" });

    setAccountLanguage("fr");
    setTitleLanguage("app");
    runner.request("choice");
    await runner.idle();
    console.info(`${LOG}:runner-004 second=${JSON.stringify({ lang: fillMock.mock.calls[1]?.[0]?.accountLanguage, opt: fillMock.mock.calls[1]?.[0]?.titleLanguage })}`);
    expect(fillMock).toHaveBeenCalledTimes(2);
    expect(fillMock.mock.calls[1]?.[0]).toMatchObject({ accountLanguage: "fr", titleLanguage: "app" });
  });

  /**
   * @req LIB-LANG-03[badger-desktop]
   * @bugfix title-sets-on-import
   * @regression-proof
   */
  it("DESKTOP-TITLE-SETS-RUNNER-005: import before catch-up succeeds still waits for catch-up before filling", async () => {
    let attempts = 0;
    const { inputs, sleeps } = runnerInputs({
      catchUp: vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("offline");
      }),
    });
    fillMock.mockResolvedValue(result(1));
    const runner = createTitleSetsRunner(inputs);

    runner.request("import");
    await runner.idle();
    console.info(`${LOG}:runner-005 attempts=${attempts} sleeps=${JSON.stringify(sleeps)}`);
    expect(attempts).toBe(2);
    expect(sleeps).toEqual([TITLE_SETS_CATCH_UP_RETRY_MS]);
    expect(fillMock).toHaveBeenCalledTimes(1);
  });

  /**
   * @req LIB-LANG-03[badger-desktop]
   * @bugfix title-sets-on-import
   * @regression-proof
   */
  it("DESKTOP-TITLE-SETS-RUNNER-006: stop cancels waiting and blocks further requests", async () => {
    const pending = Promise.withResolvers<void>();
    const { inputs } = runnerInputs({ catchUp: vi.fn(() => pending.promise) });
    fillMock.mockResolvedValue(result(0));
    const runner = createTitleSetsRunner(inputs);

    runner.request("open");
    await vi.waitFor(() => expect(inputs.catchUp).toHaveBeenCalled());
    runner.stop();
    pending.resolve();
    await runner.idle();
    runner.request("import");
    await runner.idle();
    expect(fillMock).not.toHaveBeenCalled();
  });
});
