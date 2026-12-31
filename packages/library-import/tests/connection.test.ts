/**
 * @test-id LIBRARY-IMPORT-CONNECTION-001
 * @req INGS-RESUME-01[parrot]
 * @req INGS-RESUME-01[dodo]
 * @level unit
 * @why A network outage of a few minutes marked every file still to upload as failed: an import waits for the
 *      connection without limit, says so once, and still ends at once when it is stopped or the file is at fault.
 * @covers packages/library-import/src/connection.ts
 */
import { expect, test } from "bun:test";
import { createConnectionHold } from "../src/connection";

const held = (wait: (ms: number, signal?: AbortSignal) => Promise<void>, signal?: AbortSignal) => {
  const changes: boolean[] = [];
  return { changes, hold: createConnectionHold({ log: () => {}, onChange: (waiting) => changes.push(waiting), signal, wait }) };
};

/** Fails `times` times, then answers. */
const flaky = (times: number, error: unknown = new Error("fetch failed")) => {
  let tries = 0;
  return async () => {
    tries += 1;
    if (tries <= times) throw error;
    return tries;
  };
};

test("the wait doubles from 1 s to 30 s, without limit, and is announced once", async () => {
  const waits: number[] = [];
  const { changes, hold } = held(async (ms) => void waits.push(ms));
  expect(await hold.run(flaky(8))).toBe(9);
  expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  expect(changes).toEqual([true, false]);
});

test("a request nobody answered, and a server that is down, are waited for too", async () => {
  const { hold } = held(async () => {});
  expect(await hold.run(flaky(1, Object.assign(new Error("no answer"), { status: 0 })))).toBe(2);
  expect(await hold.run(flaky(1, Object.assign(new Error("unavailable"), { status: 503 })))).toBe(2);
});

test("a fault of the file itself, or a full account, is thrown at once", async () => {
  const { changes, hold } = held(async () => {});
  await expect(hold.run(flaky(1, new Error("storage said no")))).rejects.toThrow("storage said no");
  await expect(hold.run(flaky(1, new Error("storage_quota_exceeded")))).rejects.toThrow("quota_exceeded");
  expect(changes).toEqual([]);
});

test("once one gets through, the others try again without sitting out their wait", async () => {
  let offline = true;
  const sleepers: Array<() => void> = [];
  const { changes, hold } = held((_ms, signal) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    signal!.addEventListener("abort", () => resolve(), { once: true });
    sleepers.push(resolve);
    return promise;
  });
  const work = async () => {
    if (offline) throw new Error("fetch failed");
    return "sent";
  };
  const all = [hold.run(work), hold.run(work), hold.run(work)];
  await Bun.sleep(0);
  expect(sleepers).toHaveLength(3);
  offline = false;
  // Only the first one's wait runs out.
  sleepers[0]!();
  expect(await Promise.all(all)).toEqual(["sent", "sent", "sent"]);
  expect(changes).toEqual([true, false]);
});

test("a stop of the import, or of the one file, ends the wait with the last error", async () => {
  const whole = new AbortController();
  const stoppedImport = held(async () => whole.abort(), whole.signal);
  await expect(stoppedImport.hold.run(flaky(99))).rejects.toThrow("fetch failed");
  const one = new AbortController();
  const stoppedFile = held(async () => one.abort());
  await expect(stoppedFile.hold.run(flaky(99), one.signal)).rejects.toThrow("fetch failed");
  expect([stoppedImport.changes, stoppedFile.changes]).toEqual([[true, false], [true, false]]);
});
