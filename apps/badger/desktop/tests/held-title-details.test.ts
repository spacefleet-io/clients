/**
 * @test-id DESKTOP-HELD-TITLE-DETAILS-001
 * @level unit
 * @req LIB-LOAD-02[badger-desktop]
 *
 * The desktop holds the details of the titles somebody opened, and only those. Reads overlap (an open, a push, a
 * write's refresh): the newest one must win, and a change must cost one read per open title it touched.
 */
import { describe, expect, it } from "vitest";
import { createHeldTitleDetails } from "../src/renderer/src/lib/heldTitleDetails";
import type { MediaDetails } from "../src/renderer/src/lib/libraryDb";

const title = (id: string, name: string) => ({ id, title: name, formats: [{ id: `${id}-f` }] }) as unknown as MediaDetails;

type Read = { id: string; chunks: boolean; answer: (details: MediaDetails | null) => void; fail: () => void };

/** A held set over a library whose reads the test answers by hand. */
const setup = () => {
  const reads: Read[] = [];
  const published: Record<string, MediaDetails>[] = [];
  const warnings: Record<string, unknown>[] = [];
  const held = createHeldTitleDetails({
    onChange: (next) => published.push(next),
    log: { warn: (fields) => warnings.push(fields) },
  });
  const source = {
    getMediaDetails: (id: string, { chunks }: { chunks: boolean }) =>
      new Promise<MediaDetails | null>((answer, reject) => {
        reads.push({ id, chunks, answer, fail: () => reject(new Error("read failed")) });
      }),
  };
  const hold = async (...ids: string[]) => {
    for (const id of ids) {
      const read = held.read(source, id);
      reads.at(-1)?.answer(title(id, `${id} v1`));
      await read;
    }
    reads.length = 0;
    published.length = 0;
  };
  return { held, source, reads, published, warnings, hold };
};

describe("held title details", () => {
  it("reads without segment lists and keeps the newest read when an older one answers last", async () => {
    const { held, source, reads } = setup();
    const first = held.read(source, "a");
    const second = held.read(source, "a");
    reads[1].answer(title("a", "new"));
    await second;
    reads[0].answer(title("a", "old"));
    await first;
    console.info(`[held-title-details:race] ${JSON.stringify(held.current())}`);
    expect(held.current().a.title).toBe("new");
    expect(reads.map((read) => read.chunks)).toEqual([false, false]);
  });

  it("reads again only the open titles a change names, and all of them when the change names none", async () => {
    const { held, source, reads, hold } = setup();
    await hold("a", "b");

    const named = held.refresh(source, ["b", "never-opened"]);
    expect(reads.map((read) => read.id)).toEqual(["b"]);
    reads[0].answer(title("b", "b v2"));
    expect(await named).toBe(1);
    expect(held.current().b.title).toBe("b v2");

    reads.length = 0;
    const unnamed = held.refresh(source, null);
    expect(reads.map((read) => read.id).sort()).toEqual(["a", "b"]);
    for (const read of reads) read.answer(title(read.id, "again"));
    expect(await unnamed).toBe(2);
  });

  it("keeps the same objects when the answer is unchanged, so an open page does not draw again", async () => {
    const { held, source, reads, published, hold } = setup();
    await hold("a");
    const before = held.current();
    const refresh = held.refresh(source, ["a"]);
    reads[0].answer(title("a", "a v1"));
    await refresh;
    expect(held.current()).toBe(before);
    expect(published).toEqual([]);
  });

  it("keeps what it holds when a read after a change fails, and says so", async () => {
    const { held, source, reads, warnings, hold } = setup();
    await hold("a");
    const refresh = held.refresh(source, ["a"]);
    reads[0].fail();
    await refresh;
    console.info(`[held-title-details:failed] ${JSON.stringify(warnings)}`);
    expect(held.current().a.title).toBe("a v1");
    expect(warnings).toEqual([{ mediaId: "a", message: "read failed" }]);
  });

  it("drops a title that left the library", async () => {
    const { held, source, reads, hold } = setup();
    await hold("a", "b", "c");
    held.keepOnly(new Set(["a", "b"]));
    expect(Object.keys(held.current())).toEqual(["a", "b"]);
    const refresh = held.refresh(source, ["a"]);
    reads[0].answer(null);
    await refresh;
    expect(Object.keys(held.current())).toEqual(["b"]);
  });

  it("shows a write at once and takes it back when the write fails", async () => {
    const { held, hold } = setup();
    await hold("a");
    const undo = held.update("a", (details) => ({ ...details, title: "edited" }));
    expect(held.current().a.title).toBe("edited");
    undo();
    expect(held.current().a.title).toBe("a v1");
  });

  it("forgets everything on sign-out, an answer still on its way included", async () => {
    const { held, source, reads, hold } = setup();
    await hold("a");
    const late = held.read(source, "b");
    held.clear();
    reads[0].answer(title("b", "b v1"));
    await late;
    expect(held.current()).toEqual({});
  });
});
