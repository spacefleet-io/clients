import { describe, expect, it } from "vitest";
import { inLanes } from "../src/lanes";

/** Stores whose pieces end only when the test says so. */
const createStores = () => {
  const waiting = new Map<number, { end: () => void; fail: (error: Error) => void }>();
  const started: { store: number; idx: number }[] = [];
  const closed: number[] = [];
  let opened = 0;
  return {
    waiting,
    started,
    closed,
    open: () => {
      const id = opened++;
      return { id, close: async () => void closed.push(id) };
    },
    send: ({ id }: { id: number }, piece: string, idx: number) =>
      new Promise<string>((resolve, reject) => {
        started.push({ store: id, idx });
        waiting.set(idx, { end: () => resolve(`stored ${piece}`), fail: reject });
      }),
  };
};
const settle = () => new Promise((resolve) => setTimeout(resolve));
const PIECES = ["a", "b", "c", "d", "e", "f"];

/**
 * @req PAR-UP-02 @req DODO-ADD-07 @req STOR-REUSE-01
 * @bugfix @regression-proof one piece at a time, each on a session of its own, took minutes for one comic (#9013)
 */
describe("sending the pieces of one file", () => {
  it("has four pieces in flight, and each lane keeps the store it opened", async () => {
    const stores = createStores();
    const sent = inLanes(PIECES, { signal: new AbortController().signal, open: stores.open, send: stores.send });
    await settle();
    expect(stores.started.map(({ idx }) => idx)).toEqual([0, 1, 2, 3]);

    // The third piece ends first: its lane takes the next one.
    stores.waiting.get(2)!.end();
    await settle();
    expect(stores.started.at(-1)).toEqual({ store: stores.started[2]!.store, idx: 4 });

    for (const idx of [4, 3, 1, 0]) stores.waiting.get(idx)!.end();
    await settle();
    stores.waiting.get(5)!.end();
    expect(await sent).toEqual(PIECES.map((piece) => `stored ${piece}`));
    expect(new Set(stores.started.map(({ store }) => store)).size).toBe(4);
    expect([...stores.closed].sort()).toEqual([0, 1, 2, 3]);
  });

  it("starts nothing after a failure, and fails only once the pieces under way have ended", async () => {
    const stores = createStores();
    let failure: unknown = null;
    const sent = inLanes(PIECES, { signal: new AbortController().signal, open: stores.open, send: stores.send }).catch((error: unknown) => {
      failure = error;
    });
    await settle();
    stores.waiting.get(1)!.fail(new Error("Network request failed"));
    await settle();
    stores.waiting.get(0)!.end();
    stores.waiting.get(2)!.fail(new Error("a later one"));
    await settle();
    expect(failure).toBeNull();

    stores.waiting.get(3)!.end();
    await sent;
    expect(failure).toEqual(new Error("Network request failed"));
    expect(stores.started).toHaveLength(4);
    expect(stores.closed).toHaveLength(4);
  });

  it("stops between two pieces when the upload is stopped", async () => {
    const stores = createStores();
    const stop = new AbortController();
    const sent = inLanes(PIECES, { signal: stop.signal, open: stores.open, send: stores.send });
    const rejected = expect(sent).rejects.toThrow("aborted");
    await settle();
    stop.abort();
    for (const idx of [0, 1, 2, 3]) stores.waiting.get(idx)!.end();
    await rejected;
    expect(stores.started).toHaveLength(4);
    expect(stores.closed).toHaveLength(4);
  });
});
