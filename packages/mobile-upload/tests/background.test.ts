import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBackgroundKeeper } from "../src/background";
import type { UploadBatchSnapshot, UploadSnapshot } from "../src/queue";

const batch = (over: Partial<UploadBatchSnapshot<unknown, unknown>>): UploadSnapshot<unknown, unknown> => ({
  batches: [{ id: "a", createdAt: 0, total: 4, done: 1, alreadyThere: 0, bytes: 200, sentBytes: 50, hold: null, ended: false, setAside: [], ...over }],
});

const keeper = () => {
  const phone = { show: vi.fn(), hide: vi.fn() };
  return { phone, ...createBackgroundKeeper(phone, ({ done, total }) => ({ channel: "c", title: "t", text: `${done}/${total}` })) };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("shows the progress while an import moves, and goes away when it ends (@req PAR-UP-17)", () => {
  const { phone, update } = keeper();
  update(batch({}));
  expect(phone.show).toHaveBeenLastCalledWith({ channel: "c", title: "t", text: "1/4" }, 25);
  update(batch({ done: 4, sentBytes: 200, ended: true }));
  expect(phone.hide).toHaveBeenCalledTimes(1);
});

it("does not hold the phone awake for an import waiting for Wi-Fi (@req PAR-UP-17)", () => {
  const { phone, update } = keeper();
  update(batch({}));
  update(batch({ hold: "wifi" }));
  expect(phone.hide).toHaveBeenCalledTimes(1);
  update(batch({ hold: "wifi" }));
  expect(phone.show).toHaveBeenCalledTimes(1);
});

it("gives a lost connection ten minutes, then lets the phone sleep until the network is back (@req PAR-UP-17)", () => {
  const { phone, update } = keeper();
  update(batch({ hold: "connection" }));
  vi.advanceTimersByTime(9 * 60_000);
  update(batch({ hold: "connection", sentBytes: 60 }));
  expect(phone.hide).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(phone.hide).toHaveBeenCalledTimes(1);
  update(batch({ hold: "connection", sentBytes: 61 }));
  expect(phone.show).toHaveBeenCalledTimes(2);
  update(batch({ sentBytes: 70 }));
  expect(phone.show).toHaveBeenCalledTimes(3);
});
