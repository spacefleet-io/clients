import { afterEach, describe, expect, it, vi } from "vitest";
import { createKeepAwake, watchJobsForKeepAwake, type PowerSaveBlockerLike } from "../src/main-shell/keepAwake";

/** A fake Electron powerSaveBlocker: ids count up, `endBySystem` ends one as the OS might. */
const fakeBlocker = () => {
  const started = new Set<number>();
  let next = 1;
  const blocker: PowerSaveBlockerLike = {
    start: vi.fn((type: "prevent-app-suspension") => {
      console.info(`[test] blocker start ${type} -> ${next}`);
      started.add(next);
      return next++;
    }),
    stop: vi.fn((id: number) => {
      console.info(`[test] blocker stop ${id}`);
      started.delete(id);
    }),
    isStarted: (id: number) => started.has(id),
  };
  return { blocker, started, endBySystem: (id: number) => started.delete(id) };
};

const setup = () => {
  const fake = fakeBlocker();
  const lines: string[] = [];
  const keepAwake = createKeepAwake({
    blocker: fake.blocker,
    log: (line) => {
      console.info(line);
      lines.push(line);
    },
  });
  return { ...fake, keepAwake, lines };
};

afterEach(() => {
  vi.useRealTimers();
});

describe("createKeepAwake", () => {
  it("@req INGS-AWAKE-01[badger-desktop,parrot] keeps the computer awake while work is left and lets it sleep once none is", () => {
    const { blocker, keepAwake, started, lines } = setup();
    expect(keepAwake.active()).toBe(false);

    keepAwake.set("runtime-jobs", true);
    expect(blocker.start).toHaveBeenCalledWith("prevent-app-suspension");
    expect(keepAwake.active()).toBe(true);

    keepAwake.set("runtime-jobs", true);
    keepAwake.set("window", true);
    expect(blocker.start).toHaveBeenCalledTimes(1);

    keepAwake.set("runtime-jobs", false);
    expect(keepAwake.active()).toBe(true);
    expect(blocker.stop).not.toHaveBeenCalled();

    keepAwake.set("window", false);
    expect(blocker.stop).toHaveBeenCalledWith(1);
    expect(started.size).toBe(0);
    expect(keepAwake.active()).toBe(false);
    expect(lines.some((line) => line.startsWith("[keep-awake] start: runtime-jobs has work"))).toBe(true);
    expect(lines.some((line) => line.startsWith("[keep-awake] stop: window has no work left"))).toBe(true);
  });

  it("@req INGS-AWAKE-01[badger-desktop,parrot] starts again when new work arrives after the computer was allowed to sleep", () => {
    const { blocker, keepAwake } = setup();
    keepAwake.set("import", true);
    keepAwake.set("import", false);
    keepAwake.set("import", true);
    expect(blocker.start).toHaveBeenCalledTimes(2);
    expect(keepAwake.active()).toBe(true);
  });

  it("starts a new blocker when the system ended the previous one while work is still left", () => {
    const { blocker, keepAwake, endBySystem } = setup();
    keepAwake.set("import", true);
    endBySystem(1);
    expect(keepAwake.active()).toBe(false);
    keepAwake.set("import", true);
    expect(blocker.start).toHaveBeenCalledTimes(2);
    expect(keepAwake.active()).toBe(true);
  });

  it("an idle source saying it is idle does nothing", () => {
    const { blocker, keepAwake } = setup();
    keepAwake.set("import", false);
    expect(blocker.start).not.toHaveBeenCalled();
    expect(blocker.stop).not.toHaveBeenCalled();
  });

  it("release on quit lets the computer sleep and forgets every source", () => {
    const { blocker, keepAwake } = setup();
    keepAwake.set("a", true);
    keepAwake.set("b", true);
    keepAwake.release("quit");
    expect(blocker.stop).toHaveBeenCalledTimes(1);
    expect(keepAwake.active()).toBe(false);
    keepAwake.set("a", false);
    expect(blocker.stop).toHaveBeenCalledTimes(1);
  });

  it("a blocker that cannot start is logged, not thrown", () => {
    const lines: string[] = [];
    const keepAwake = createKeepAwake({
      blocker: {
        start: () => {
          throw new Error("no power service");
        },
        stop: vi.fn(),
        isStarted: () => false,
      },
      log: (line) => lines.push(line),
    });
    expect(() => keepAwake.set("import", true)).not.toThrow();
    expect(keepAwake.active()).toBe(false);
    expect(lines).toContain("[keep-awake] start failed: no power service");
  });
});

describe("watchJobsForKeepAwake", () => {
  it("@req INGS-AWAKE-01[badger-desktop,parrot] stays awake while a job is queued or running (processing or uploading), sleeps once all ended", async () => {
    vi.useFakeTimers();
    const { keepAwake } = setup();
    let jobs: { status: string }[] = [{ status: "running" }, { status: "queued" }];
    const watch = watchJobsForKeepAwake({ keepAwake, source: "runtime-jobs", list: async () => jobs, log: console.info, intervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(keepAwake.active()).toBe(true);

    jobs = [{ status: "succeeded" }, { status: "queued" }];
    await vi.advanceTimersByTimeAsync(1000);
    expect(keepAwake.active()).toBe(true);

    jobs = [{ status: "succeeded" }, { status: "failed" }, { status: "interrupted" }, { status: "cancelled" }];
    await vi.advanceTimersByTimeAsync(1000);
    expect(keepAwake.active()).toBe(false);
    watch.stop();
  });

  it("an unreadable job list keeps the last answer", async () => {
    vi.useFakeTimers();
    const { keepAwake } = setup();
    let answer: () => Promise<{ status: string }[] | null> = async () => [{ status: "running" }];
    const watch = watchJobsForKeepAwake({ keepAwake, source: "runtime-jobs", list: () => answer(), log: console.info, intervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(keepAwake.active()).toBe(true);

    answer = async () => null;
    await vi.advanceTimersByTimeAsync(1000);
    expect(keepAwake.active()).toBe(true);

    answer = async () => {
      throw new Error("runtime down");
    };
    await vi.advanceTimersByTimeAsync(1000);
    expect(keepAwake.active()).toBe(true);
    watch.stop();
  });

  it("a check asked during a look runs once more after it, with the newest jobs", async () => {
    const { keepAwake } = setup();
    const looks: PromiseWithResolvers<{ status: string }[]>[] = [];
    const watch = watchJobsForKeepAwake({
      keepAwake,
      source: "import",
      list: () => {
        const look = Promise.withResolvers<{ status: string }[]>();
        looks.push(look);
        return look.promise;
      },
      log: console.info,
      intervalMs: 60_000,
    });
    // The first look (at creation) is still out: this check only asks for one more.
    await watch.check();
    expect(looks).toHaveLength(1);
    looks[0]!.resolve([{ status: "running" }]);
    await vi.waitFor(() => expect(looks).toHaveLength(2));
    expect(keepAwake.active()).toBe(true);
    looks[1]!.resolve([{ status: "succeeded" }]);
    await vi.waitFor(() => expect(keepAwake.active()).toBe(false));
    watch.stop();
  });
});
