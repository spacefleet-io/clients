/**
 * @level unit
 * @req ACCT-SCALE-01[badger-desktop,badger-mobile]: the app's yes or no about videos above 1080p, sent only while the
 *      automatic plan is on, never from a library that cannot be judged, and never for another account.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ABOVE_1080P_REPORT_DELAY_MS as DELAY,
  ABOVE_1080P_REPORT_INTERVAL_MS as INTERVAL,
  createAbove1080pReports,
} from "../src/above1080pReport";

const setup = () => {
  const world = { token: "a" as string | null, on: true, stored: true as boolean | null, statusError: null as Error | null };
  const sent: Array<[string, boolean]> = [];
  const notes: string[] = [];
  const readStatus = vi.fn(async () => {
    if (world.statusError) throw world.statusError;
    return { autoScale: world.on ? {} : null };
  });
  const readStored = vi.fn(async () => world.stored);
  const reports = createAbove1080pReports({
    token: () => world.token,
    readStatus,
    readStored,
    report: async (token, stored) => (sent.push([token, stored]), { kept: true }),
    onDone: ({ stored, kept }) => void notes.push(`done:${stored}:${kept}`),
    onSkipped: (reason) => void notes.push(reason),
    onError: (reason) => void notes.push(`error:${reason}`),
  });
  return { world, sent, notes, readStatus, readStored, reports };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("answers once for a burst of changes, then again no sooner than the interval", async () => {
  const t = setup();
  for (let i = 0; i < 5; i += 1) t.reports.changed();
  await vi.advanceTimersByTimeAsync(DELAY);
  expect(t.sent).toEqual([["a", true]]);
  t.world.stored = false;
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(INTERVAL - 1);
  expect(t.sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(t.sent).toEqual([["a", true], ["a", false]]);
  await vi.advanceTimersByTimeAsync(INTERVAL * 3);
  expect(t.readStatus).toHaveBeenCalledTimes(2);
});

it("sends nothing, and does not even read the library, while the plan is off", async () => {
  const t = setup();
  t.world.on = false;
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(INTERVAL * 2);
  expect(t.sent).toEqual([]);
  expect(t.readStored).not.toHaveBeenCalled();
});

it("waits for a library it cannot judge instead of saying no", async () => {
  const t = setup();
  t.world.stored = null;
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(DELAY);
  expect(t.sent).toEqual([]);
  t.world.stored = true;
  await vi.advanceTimersByTimeAsync(INTERVAL);
  expect(t.sent).toEqual([["a", true]]);
  expect(t.notes).toEqual(["library_not_ready", "done:true:true"]);
});

it("never sends one account's answer for another", async () => {
  const t = setup();
  t.readStored.mockImplementationOnce(async () => ((t.world.token = "b"), true));
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(DELAY);
  expect(t.sent).toEqual([]);
  t.world.stored = false;
  await vi.advanceTimersByTimeAsync(INTERVAL);
  expect(t.sent).toEqual([["b", false]]);
});

it("answers again for a change that arrives during an answer", async () => {
  const t = setup();
  t.readStored.mockImplementationOnce(async () => (t.reports.changed(), false));
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(DELAY + INTERVAL);
  expect(t.sent).toEqual([["a", false], ["a", true]]);
});

it("waits for the next change after a failure, and is silent when signed out or stopped", async () => {
  const t = setup();
  t.world.statusError = new Error("offline");
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(INTERVAL * 2);
  expect(t.notes).toEqual(["error:offline"]);
  t.world.statusError = null;
  t.world.token = null;
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(INTERVAL);
  expect(t.readStatus).toHaveBeenCalledTimes(1);
  t.world.token = "a";
  t.reports.changed();
  t.reports.stop();
  t.reports.changed();
  await vi.advanceTimersByTimeAsync(INTERVAL * 2);
  expect(t.sent).toEqual([]);
});
