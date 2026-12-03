/**
 * @bugfix software-transcode-starves-ui @regression-proof
 *
 * #5775 (INGS-LANE-04, Chris 2026-12-02): on a computer with no hardware video
 * encoder, background software ffmpeg transcodes took ~1.4 of 2 cores for
 * hours and froze Badger's UI (#5496). On such a host only:
 *   - one software transcode runs at a time (the next waits for its slot);
 *   - a software transcode is frozen while the user plays a video or
 *     interacts, and continues once both are idle;
 *   - a software transcode may use every core but one.
 * A host with a hardware encoder (or not yet detected) keeps INGS-LANE-02 as is.
 */

import type { ProcessControlBackend, ProcessHandle } from "@space/desktop-platform";
import { describe, expect, it } from "vitest";
import { createEncodePlaybackGate, type Admission } from "../src/playbackGate";

const makeGate = (cpuCount = 4) => {
  const calls: string[] = [];
  const backend: ProcessControlBackend = {
    name: "fake",
    throttleKind: "affinity",
    reconcileMs: 0,
    open: (pid): ProcessHandle => {
      calls.push(`open:${pid}`);
      return {
        suspend: () => calls.push(`suspend:${pid}`),
        resume: () => calls.push(`resume:${pid}`),
        throttle: (cores = 1) => calls.push(`throttle:${pid}:${cores}`),
        unthrottle: () => calls.push(`unthrottle:${pid}`),
        close: () => calls.push(`close:${pid}`),
      };
    },
  };
  const logs: string[] = [];
  const gate = createEncodePlaybackGate({
    backend,
    cpuCount: () => cpuCount,
    info: (message) => logs.push(message),
    warn: (message) => logs.push(`warn:${message}`),
  });
  return { gate, calls, logs };
};

const softwareOnly = (cpuCount = 4) => {
  const made = makeGate(cpuCount);
  made.gate.setHostEncoder({ hardware: false });
  return made;
};

/** Settles pending promise callbacks (microtasks only, no clock). */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

const track = (promise: Promise<Admission | null>) => {
  const state: { admission: Admission | null | undefined } = { admission: undefined };
  void promise.then((admission) => {
    state.admission = admission;
  });
  return state;
};

describe("software-only host: one software transcode at a time (INGS-LANE-04) @bugfix @regression-proof", () => {
  it("a second software admission waits until the first child is released", async () => {
    const { gate } = softwareOnly();
    const first = await gate.admit(undefined, { software: true });
    expect(first).not.toBeNull();
    const child = first!.attach(1);
    const second = track(gate.admit(undefined, { software: true }));
    await flush();
    expect(second.admission).toBeUndefined();
    expect(gate.snapshot()).toMatchObject({ softwareSlots: 1, waiting: 1 });
    child.release();
    await flush();
    expect(second.admission).not.toBeNull();
    expect(second.admission).toBeDefined();
  });

  it("a reservation holds the slot until attached; cancelling it frees the slot", async () => {
    const { gate } = softwareOnly();
    const first = await gate.admit(undefined, { software: true });
    const second = track(gate.admit(undefined, { software: true }));
    await flush();
    expect(second.admission).toBeUndefined();
    first!.cancel();
    first!.cancel(); // idempotent
    await flush();
    expect(second.admission).toBeTruthy();
    expect(gate.snapshot().softwareSlots).toBe(1);
  });

  it("waiters start in arrival order", async () => {
    const { gate } = softwareOnly();
    const first = await gate.admit(undefined, { software: true });
    const order: string[] = [];
    const b = gate.admit(undefined, { software: true }).then((a) => (order.push("b"), a));
    const c = gate.admit(undefined, { software: true }).then((a) => (order.push("c"), a));
    first!.cancel();
    (await b)!.cancel();
    await c;
    expect(order).toEqual(["b", "c"]);
  });

  it("copy remuxes (not software) are never held by the software slot", async () => {
    const { gate } = softwareOnly();
    const first = await gate.admit(undefined, { software: true });
    first!.attach(1);
    await expect(gate.admit()).resolves.not.toBeNull();
  });

  it("an abort while waiting resolves null and frees nothing it did not hold", async () => {
    const { gate } = softwareOnly();
    await gate.admit(undefined, { software: true });
    const controller = new AbortController();
    const waiting = gate.admit(controller.signal, { software: true });
    controller.abort();
    await expect(waiting).resolves.toBeNull();
    expect(gate.snapshot()).toMatchObject({ waiting: 0, softwareSlots: 1 });
    await expect(gate.admit(AbortSignal.abort(), { software: true })).resolves.toBeNull();
  });
});

describe("software-only host: frozen while the user plays or interacts (INGS-LANE-04) @bugfix @regression-proof", () => {
  it("user activity freezes a running software transcode and idle resumes it", () => {
    const { gate, calls } = softwareOnly();
    const child = gate.attach(1, { software: true });
    gate.setActivity({ userActive: true });
    expect(child.isSuspended()).toBe(true);
    gate.setActivity({ userActive: false });
    expect(child.isSuspended()).toBe(false);
    expect(calls).toEqual(["open:1", "throttle:1:3", "suspend:1", "resume:1"]);
  });

  it("playback freezes it too, even under an INGS-LANE-02 full policy, and both must be idle to resume", () => {
    const { gate } = softwareOnly();
    const child = gate.attach(1, { software: true });
    gate.setActivity({ playbackActive: true, userActive: true });
    expect(child.isSuspended()).toBe(true);
    gate.setActivity({ userActive: false });
    expect(child.isSuspended()).toBe(true);
    gate.setActivity({ playbackActive: false });
    expect(child.isSuspended()).toBe(false);
  });

  it("no software transcode starts while the user is busy", async () => {
    const { gate } = softwareOnly();
    gate.setActivity({ userActive: true });
    const waiting = track(gate.admit(undefined, { software: true }));
    await flush();
    expect(waiting.admission).toBeUndefined();
    gate.setActivity({ userActive: false });
    await flush();
    expect(waiting.admission).toBeTruthy();
  });

  it("a non-software child follows the policy only, not the activity", () => {
    const { gate, calls } = softwareOnly();
    const child = gate.attach(2);
    gate.setActivity({ userActive: true });
    expect(child.isSuspended()).toBe(false);
    expect(calls).toEqual(["open:2"]);
  });
});

describe("software-only host: one core stays free (INGS-LANE-04) @bugfix @regression-proof", () => {
  it.each([
    [8, 7],
    [4, 3],
    [2, 1],
    [1, 1],
  ])("%i effective cores: a software transcode runs on %i", (cores, cap) => {
    const { gate, calls } = softwareOnly(cores);
    gate.attach(5, { software: true });
    expect(calls).toEqual(["open:5", `throttle:5:${cap}`]);
  });

  it("the INGS-LANE-02 throttle (one core) still wins over the cap while a lease asks for it on a hardware path", () => {
    const { gate, calls } = softwareOnly();
    gate.attach(6);
    gate.setPolicy("throttle");
    expect(calls).toEqual(["open:6", "throttle:6:1"]);
  });

  it("a host found software-only after the child started caps it then; release closes the handle", () => {
    const { gate, calls } = makeGate(4);
    const child = gate.attach(7, { software: true });
    gate.setHostEncoder({ hardware: false });
    child.release();
    expect(calls).toEqual(["open:7", "throttle:7:3", "close:7"]);
  });
});

describe("hardware or unknown host: today's behaviour (INGS-LANE-02) @bugfix @regression-proof", () => {
  it.each([
    ["unknown", null],
    ["hardware", true],
  ] as const)("%s host: no slot limit, no pause on activity, no cap", async (_label, hardware) => {
    const { gate, calls } = makeGate(4);
    if (hardware !== null) gate.setHostEncoder({ hardware });
    const a = await gate.admit(undefined, { software: true });
    a!.attach(1);
    const b = await gate.admit(undefined, { software: true });
    expect(b).not.toBeNull();
    b!.attach(2);
    gate.setActivity({ userActive: true, playbackActive: true });
    expect(calls).toEqual(["open:1", "open:2"]);
    expect(gate.snapshot()).toMatchObject({ hostSoftwareOnly: hardware === null ? null : false, softwareSlots: 2, suspended: 0 });
  });
});

describe("software-only host: shutdown leaves nothing stuck @bugfix @regression-proof", () => {
  it("shutdown thaws and uncaps every child and admits every waiter", async () => {
    const { gate, calls } = softwareOnly();
    gate.attach(1, { software: true });
    gate.setActivity({ userActive: true });
    const waiting = gate.admit(undefined, { software: true });
    gate.shutdown();
    await expect(waiting).resolves.not.toBeNull();
    expect(calls).toEqual(["open:1", "throttle:1:3", "suspend:1", "unthrottle:1", "resume:1"]);
  });
});
