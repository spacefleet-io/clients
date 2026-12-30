/**
 * @test-id PARROT-DESKTOP-LIBRARY-START-001
 * @level unit (the real sealed copy on disk; the server answers when the test says so)
 * @req OFFL-NET-01[parrot] PAR-OFFL-03[parrot]
 * @why On a network that accepts and never answers, the library kept on this computer opens at once instead of the
 *   window staying on its loading screen; the server's library still replaces it when it comes, and nothing of it stays
 *   on the computer after a sign-out.
 * @covers apps/parrot/desktop/src/main/libraryStart.ts
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createFirstOpen, createLibraryCopy } from "../src/main/libraryStart";

const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 8).toString("base64");
const bytes = (text: string) => new TextEncoder().encode(text);
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const copyIn = () => {
  const dir = mkdtempSync(join(tmpdir(), "parrot-start-"));
  dirs.push(dir);
  const fail = vi.fn();
  return { dir, fail, copy: createLibraryCopy({ dir, log: (line) => console.info(line), fail }) };
};

const start = (kept: number | null) => {
  let version: number | null = null;
  const { promise: server, resolve: answer } = Promise.withResolvers<number | null>();
  const load = vi.fn(async () => {
    version = (await server) ?? version;
    return version;
  });
  const changed = vi.fn();
  const openCopy = vi.fn(async () => {
    version = kept;
    return kept !== null;
  });
  const open = createFirstOpen({ openCopy, load, shown: async () => version, version: () => version, changed, fail: (line) => console.info(line) });
  return { open, answer, load, changed, openCopy };
};

describe("the first read of the library", () => {
  test("the kept copy opens while the server says nothing, and the server's newer library is shown when it comes", async () => {
    const { open, answer, load, changed } = start(4);
    expect(await open("session")).toBe(4);
    expect(changed).not.toHaveBeenCalled();
    answer(6);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(load).toHaveBeenCalledTimes(1);
  });

  test("the same library from the server, or a server that fails, leaves the window as it is", async () => {
    for (const late of [4, null]) {
      const { open, answer, load, changed } = start(4);
      await open("session");
      answer(late);
      await load.mock.results[0]!.value;
      await Promise.resolve();
      expect(changed).not.toHaveBeenCalled();
    }
  });

  test("with no copy the window gets the server's library", async () => {
    const { open, answer, changed } = start(null);
    const opened = open("session");
    answer(6);
    expect(await opened).toBe(6);
    expect(changed).not.toHaveBeenCalled();
  });

  test("reads asked together open once, and another session's read does not wait for the first one's", async () => {
    const { open, load, openCopy } = start(null);
    void open("session");
    void open("session");
    expect(openCopy).toHaveBeenCalledTimes(1);
    void open("another session");
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
});

describe("the copy on this computer", () => {
  test("holds the last library kept, for its own key only", async () => {
    const { copy, fail } = copyIn();
    void copy.keep(KEY, bytes("one"), 1);
    void copy.keep(KEY, bytes("two"), 2);
    expect(await copy.open(OTHER_KEY)).toBeNull();
    const opened = await copy.open(KEY);
    expect(opened?.version).toBe(2);
    expect(new TextDecoder().decode(opened?.dbBytes)).toBe("two");
    expect(fail).not.toHaveBeenCalled();
  });

  test("a sign-out during a write leaves no file, and the next account's library is kept again", async () => {
    const { copy, dir } = copyIn();
    void copy.keep(KEY, bytes("one"), 1);
    await copy.remove();
    expect(readdirSync(dir)).toEqual([]);
    await copy.keep(KEY, bytes("one"), 1);
    expect((await copy.open(KEY))?.version).toBe(1);
  });
});
