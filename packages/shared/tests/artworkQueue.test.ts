/**
 * @test-id SHARED-ARTWORK-QUEUE-001
 * @level unit
 * @req UX-WAIT-07
 * @why Every cover of Home was asked for at the same moment, so the ones on screen shared the connection with dozens
 *   nobody could see. This queue decides which one is downloaded next; a mistake here either loads covers in the wrong
 *   order or leaves some never loaded.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARTWORK_SLOT_MS,
  ArtworkDownloadDropped,
  artworkPlaceIn,
  createArtworkQueue,
  type ArtworkPlace,
  type ArtworkQueue,
} from "../src/artworkQueue";

const VIEW = { width: 1000, height: 800 };
/** A 100x150 tile at `left`, `top` of a 1000x800 window. */
const at = (left: number, top: number): ArtworkPlace => artworkPlaceIn({ left, top, width: 100, height: 150 }, VIEW);

/** Downloads that stay open until the test ends them, and the order they were started in. */
const downloads = (queue: ArtworkQueue) => {
  const started: string[] = [];
  const open = new Map<string, { ok: (value: string) => void; fail: (error: Error) => void }>();
  const ask = (key: string) =>
    queue.run(key, () => {
      started.push(key);
      return new Promise<string>((ok, fail) => open.set(key, { ok, fail }));
    });
  const finish = async (key: string) => {
    open.get(key)?.ok(`picture ${key}`);
    await turn();
  };
  const fail = async (key: string) => {
    open.get(key)?.fail(new Error("network"));
    await turn();
  };
  return { started, ask, finish, fail };
};
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const ignore = () => undefined;

afterEach(() => vi.useRealTimers());

describe("cover download queue (UX-WAIT-07)", () => {
  it("takes the visible covers row by row, then the ones below the window, then the ones a row hides", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask, finish } = downloads(queue);
    const tiles: Record<string, ArtworkPlace> = {
      "hidden below": at(1200, 1000),
      "row 2 left": at(0, 300),
      "hidden row 1": at(1200, 0),
      "row 1 right": at(500, 0),
      below: at(0, 1000),
      "row 1 left": at(0, 0),
      "row 2 right": at(500, 300),
    };
    for (const [key, place] of Object.entries(tiles)) {
      queue.watch(key, () => place);
      ask(key).catch(ignore);
    }
    await turn();
    for (let i = 0; i < 6; i += 1) await finish(started[started.length - 1]!);
    expect(started).toEqual(["row 1 left", "row 1 right", "row 2 left", "row 2 right", "below", "hidden row 1", "hidden below"]);
  });

  it("starts the cover scrolled into view next", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask, finish } = downloads(queue);
    let scroll = 0;
    for (const [index, key] of ["a", "b", "c", "far"].entries()) {
      queue.watch(key, () => at(0, (key === "far" ? 3000 : index * 160) - scroll));
      ask(key).catch(ignore);
    }
    await turn();
    expect(started).toEqual(["a"]);
    scroll = 2900;
    await finish("a");
    expect(started).toEqual(["a", "far"]);
  });

  it("never runs more than the limit at once", async () => {
    const queue = createArtworkQueue({ limit: 2 });
    const { started, ask, finish } = downloads(queue);
    for (const [index, key] of ["a", "b", "c", "d"].entries()) {
      queue.watch(key, () => at(index * 110, 0));
      ask(key).catch(ignore);
    }
    await turn();
    expect(started).toEqual(["a", "b"]);
    await finish("b");
    expect(started).toEqual(["a", "b", "c"]);
  });

  it("drops a waiting cover whose tile went away, and downloads it when it is asked for again", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask, finish } = downloads(queue);
    queue.watch("a", () => at(0, 0));
    const unwatch = queue.watch("gone", () => at(110, 0));
    queue.watch("c", () => at(220, 0));
    ask("a").catch(ignore);
    const gone = ask("gone");
    const verdict = expect(gone).rejects.toBeInstanceOf(ArtworkDownloadDropped);
    ask("c").catch(ignore);
    await turn();
    unwatch();
    await finish("a");
    await verdict;
    expect(started).toEqual(["a", "c"]);

    queue.watch("gone", () => at(110, 0));
    const again = ask("gone");
    await finish("c");
    await finish("gone");
    expect(await again).toBe("picture gone");
  });

  it("puts a cover whose tile left before the ask behind the others instead of past the limit", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask, finish } = downloads(queue);
    queue.watch("passed", () => at(0, 0))();
    queue.watch("a", () => at(0, 0));
    queue.watch("b", () => at(110, 3000));
    for (const key of ["passed", "a", "b"]) ask(key).catch(ignore);
    await turn();
    expect(started).toEqual(["a"]);
    await finish("a");
    await finish("b");
    expect(started).toEqual(["a", "b", "passed"]);
  });

  it("starts a picture no tile shows at once, whatever is running", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask } = downloads(queue);
    queue.watch("a", () => at(0, 0));
    ask("a").catch(ignore);
    await turn();
    ask("player picture").catch(ignore);
    expect(started).toEqual(["a", "player picture"]);
  });

  it("downloads a cover shown by two tiles once, at the better of their places", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask, finish } = downloads(queue);
    queue.watch("first", () => at(0, 0));
    queue.watch("b", () => at(110, 200));
    queue.watch("twice", () => at(0, 3000));
    queue.watch("twice", () => at(110, 0));
    ask("first").catch(ignore);
    ask("b").catch(ignore);
    const one = ask("twice");
    const two = ask("twice");
    await turn();
    await finish("first");
    await finish("twice");
    expect(await Promise.all([one, two])).toEqual(["picture twice", "picture twice"]);
    expect(started).toEqual(["first", "twice", "b"]);
  });

  it("gives a failed cover's turn to the next, and lets it be asked for again", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask, fail, finish } = downloads(queue);
    queue.watch("a", () => at(0, 0));
    queue.watch("b", () => at(110, 0));
    const failed = expect(ask("a")).rejects.toThrow("network");
    ask("b").catch(ignore);
    await turn();
    await fail("a");
    await failed;
    expect(started).toEqual(["a", "b"]);
    ask("a").catch(ignore);
    await finish("b");
    expect(started).toEqual(["a", "b", "a"]);
  });

  it("gives a stuck cover's turn to the next, and still shows it when it ends", async () => {
    vi.useFakeTimers();
    const queue = createArtworkQueue({ limit: 1 });
    const started: string[] = [];
    let end: (value: string) => void = ignore;
    queue.watch("stuck", () => at(0, 0));
    queue.watch("b", () => at(110, 0));
    const stuck = queue.run("stuck", () => {
      started.push("stuck");
      return new Promise<string>((resolve) => (end = resolve));
    });
    void queue.run("b", async () => started.push("b"));
    await vi.advanceTimersByTimeAsync(ARTWORK_SLOT_MS - 1);
    expect(started).toEqual(["stuck"]);
    await vi.advanceTimersByTimeAsync(2);
    expect(started).toEqual(["stuck", "b"]);
    end("late picture");
    expect(await stuck).toBe("late picture");
  });

  it("drops everything waiting on release, and works again afterwards", async () => {
    const queue = createArtworkQueue({ limit: 1 });
    const { started, ask, finish } = downloads(queue);
    queue.watch("a", () => at(0, 0));
    queue.watch("b", () => at(110, 0));
    ask("a").catch(ignore);
    const dropped = expect(ask("b")).rejects.toBeInstanceOf(ArtworkDownloadDropped);
    await turn();
    queue.release();
    await dropped;
    ask("b").catch(ignore);
    await finish("a");
    expect(started).toEqual(["a", "b"]);
  });
});
