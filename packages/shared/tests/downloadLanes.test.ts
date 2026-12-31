/**
 * @test-id SHARED-DOWNLOAD-LANES-001
 * @level unit
 * @req STOR-REUSE-02[dodo]
 * @why Opening a large comic took a session per piece: about 40 of the 65 ms each piece cost on a phone. The pieces of
 *   one file share at most four sessions, which end when nothing is asked for, when the account changes and on
 *   `clear()`; sessions of a connection that died in silence never hold up the pieces asked for again.
 * @bugfix @regression-proof
 * @covers packages/shared/src/downloadLanes.ts
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDownloadLanes, DOWNLOAD_LANES_PER_FILE, DOWNLOAD_SESSION_IDLE_MS, DOWNLOAD_SESSION_STUCK_MS } from "../src/downloadLanes";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setup = () => {
  const sessions: { media: string; token: string; keys: string[]; closed: boolean }[] = [];
  /** Keys whose answer never comes. */
  const dead = new Set<string>();
  const lanes = createDownloadLanes({
    openSession: (token, { objectKey }) => {
      const session = { media: objectKey.split("/")[1], token, keys: [] as string[], closed: false };
      sessions.push(session);
      let tail: Promise<unknown> = Promise.resolve();
      return {
        download: (key) => {
          session.keys.push(key);
          const run = tail.then(async () => {
            if (dead.has(key)) await new Promise(() => undefined);
            await new Promise((resolve) => setTimeout(resolve, 10));
            return new TextEncoder().encode(key);
          });
          tail = run;
          return run;
        },
        close: async () => void (session.closed = true),
      };
    },
  });
  const pieces = (media: string, from: number, count: number, token = "token") =>
    Promise.all(Array.from({ length: count }, (_, i) => lanes.download(token, `media/${media}/piece-${from + i}`, "ana")));
  return { sessions, dead, lanes, pieces };
};

it("reads a whole file over four sessions and ends them once nothing is asked for", async () => {
  const { sessions, pieces } = setup();
  const got = pieces("a", 0, 40);
  await vi.advanceTimersByTimeAsync(1_000);
  expect((await got).map((bytes) => new TextDecoder().decode(bytes))).toEqual(Array.from({ length: 40 }, (_, i) => `media/a/piece-${i}`));
  expect(sessions).toHaveLength(DOWNLOAD_LANES_PER_FILE);
  expect(sessions.some(({ closed }) => closed)).toBe(false);

  await vi.advanceTimersByTimeAsync(DOWNLOAD_SESSION_IDLE_MS);
  expect(sessions.every(({ closed }) => closed)).toBe(true);
});

it("never mixes files or accounts on one session", async () => {
  const { sessions, pieces, lanes } = setup();
  const got = Promise.all([pieces("a", 0, 1), pieces("b", 0, 1)]);
  await vi.advanceTimersByTimeAsync(100);
  await got;
  const other = pieces("a", 1, 1, "another-account");
  await vi.advanceTimersByTimeAsync(100);
  await other;
  expect(sessions.map(({ media, token, closed }) => [media, token, closed])).toEqual([
    ["a", "token", true],
    ["b", "token", false],
    ["a", "another-account", false],
  ]);
  lanes.clear();
  expect(sessions.every(({ closed }) => closed)).toBe(true);
});

it("asks for a piece again on a new session when the connection died in silence", async () => {
  const { sessions, dead, pieces } = setup();
  for (let i = 0; i < DOWNLOAD_LANES_PER_FILE; i += 1) dead.add(`media/a/piece-${i}`);
  void pieces("a", 0, DOWNLOAD_LANES_PER_FILE);
  await vi.advanceTimersByTimeAsync(DOWNLOAD_SESSION_STUCK_MS + 1);
  dead.clear();
  const again = pieces("a", 0, DOWNLOAD_LANES_PER_FILE);
  await vi.advanceTimersByTimeAsync(100);
  expect(await again).toHaveLength(DOWNLOAD_LANES_PER_FILE);
  expect(sessions).toHaveLength(2 * DOWNLOAD_LANES_PER_FILE);
});
