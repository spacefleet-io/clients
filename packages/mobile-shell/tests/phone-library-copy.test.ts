/**
 * @test-id MOBILE-SHELL-PHONE-LIBRARY-COPY-001
 * @level unit
 * @bugfix @regression-proof
 * @req OFFL-NET-01[parrot]
 * @req DODO-READ-05[dodo]
 * @req DODO-READ-07[dodo]
 * @why OFFL-NET-01: a phone keeps the account's library as a file, opens it at once without the server, and keeps it
 *   whole whatever happens meanwhile: a read during a replacement waits for the new library, a download whose write is
 *   cut short leaves the old copy, a save that failed is put back, and sign-out leaves nothing. The file, its marker
 *   and the server's library are the app's own, so two apps on one phone never share a copy. The server, the file
 *   system and SQLite are replaced; the rules are the real code.
 * @why Agent 2026-12-29 (#8662): a sign-out during a download left the readable library on the phone, open again for
 *   whoever signed in next; it also left the copies a cut download and a save keep beside it.
 * @why Agent 2026-12-31 (dodo-real-library): reading or writing a 20 MB library as one text took about 140 MB of
 *   Android's 192 MB for an app, so Android closed the screens of a hidden Dodo and read aloud fell silent.
 * @why Agent 2026-12-31 (#9176): a bookmark made just before the app was closed was lost. The save had written it into
 *   the phone's library and not to the account; at the next start the waiting list found it there and emptied itself.
 * @covers packages/mobile-shell/src/phone-app/library-copy.ts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ version: 1, schema: 1, asked: [] as string[], missing: false, rest: new Uint8Array() }));
/** A database file: its schema number where SQLite keeps it, then the text a query answers. */
const HEADER_BYTES = 100;
const libraryFile = () => {
  const file = Buffer.concat([Buffer.alloc(HEADER_BYTES), Buffer.from(`library ${server.version}`), server.rest]);
  file.writeUInt32BE(server.schema, 60);
  return new Uint8Array(file);
};

vi.mock("@space/shared/api", () => ({
  getLibraryDbForLaunch: async (_token: string, app: string) => void server.asked.push(app),
  downloadStorageObjectViaTunnel: async () => new Uint8Array(),
}));
vi.mock("../src/libraryEnvelope", () => ({ decryptBytesToBytes: async (_key: string, bytes: Uint8Array) => bytes }));
vi.mock("../src/libraryOps", () => ({ fflateCodec: {} }));
vi.mock("../src/librarySnapshot", () => ({
  openRemoteLibrarySnapshot: async (_key: string, deps: { getLibraryDb: () => Promise<unknown> }) => {
    await deps.getLibraryDb();
    if (server.missing) throw new Error("LIBRARY_MISSING");
    return { dbBytes: libraryFile(), snapshotVersion: server.version };
  },
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("react-native-quick-crypto", () => ({ default: {} }));

import { fflateCodec } from "../src/libraryOps";
import { createPhoneLibraryCopy } from "../src/phone-app/library-copy";

const NEWEST_SCHEMA = 1;
const decode = (base64: string) => Buffer.from(base64, "base64").subarray(HEADER_BYTES).toString();

/** A phone with one app's library copy; what a query answers is the text of the file SQLite opened. */
const phone = () => {
  const disk = new Map<string, string>();
  const items = new Map<string, string>();
  const gate = { write: async () => undefined as void, move: async () => undefined as void, closed: 0 };
  /** The longest text that crossed between the app and its files at once. */
  const crossed = { longest: 0 };
  const cross = (text: string) => {
    crossed.longest = Math.max(crossed.longest, text.length);
    return text;
  };
  const find = (name: string) => [...disk.keys()].find((path) => path.endsWith(`/${name}`));
  const start = () =>
    createPhoneLibraryCopy({
      app: "dodo",
      upgradeStatements: (fileVersion) => {
        if (fileVersion > NEWEST_SCHEMA) throw new Error("newer schema");
        return [];
      },
      sqlite: {
        openDatabase: async ({ name }) => {
          const path = find(name);
          if (!path) throw new Error(`no file ${name}`);
          return {
            executeSql: async (sql) => {
              const row = sql === "PRAGMA user_version" ? { user_version: 1 } : { text: decode(disk.get(path) ?? "") };
              return [{ rows: { length: 1, item: () => row } }];
            },
            sqlBatch: async (statements) => void disk.set(path, Buffer.concat([Buffer.alloc(HEADER_BYTES), Buffer.from(String((statements[0] as [string, unknown[]])[0]))]).toString("base64")),
            close: async () => undefined,
          };
        },
      },
      files: {
        DocumentDirectoryPath: "/data/app/files",
        LibraryDirectoryPath: "/data/app/library",
        CachesDirectoryPath: "/data/app/cache",
        exists: async (path) => disk.has(path),
        mkdir: async () => undefined,
        appendFile: async (path, data) => {
          await gate.write();
          disk.set(path, Buffer.concat([Buffer.from(disk.get(path) ?? "", "base64"), Buffer.from(cross(data), "base64")]).toString("base64"));
        },
        stat: async (path) => ({ size: Buffer.from(disk.get(path) ?? "", "base64").length }),
        read: async (path, length, position) => cross(Buffer.from(disk.get(path) ?? "", "base64").subarray(position, position + length).toString("base64")),
        readFile: async (path) => cross(disk.get(path) ?? ""),
        moveFile: async (from, to) => {
          await gate.move();
          disk.set(to, disk.get(from)!);
          disk.delete(from);
        },
        copyFile: async (from, to) => void disk.set(to, disk.get(from)!),
        unlink: async (path) => void disk.delete(path),
      },
      codec: fflateCodec,
      storage: {
        getItem: async (key) => items.get(key) ?? null,
        setItem: async (key, value) => void items.set(key, value),
        removeItem: async (key) => void items.delete(key),
      },
      onClosed: () => void (gate.closed += 1),
      log: () => undefined,
    });
  return { disk, items, gate, crossed, find, start };
};
const textOf = async (copy: ReturnType<ReturnType<typeof phone>["start"]>) => (await copy.query<{ text: string }>("SELECT text"))[0]?.text;

beforeEach(() => {
  server.version = 1;
  server.schema = NEWEST_SCHEMA;
  server.asked = [];
  server.missing = false;
  server.rest = new Uint8Array();
});

describe("the phone's library copy", () => {
  it("takes a large library to and from the file whole, a small part at a time", async () => {
    server.rest = Uint8Array.from({ length: 5 * 1024 * 1024 + 7 }, (_, at) => (at * 31 + (at >> 12)) % 251);
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    expect(Buffer.compare(await copy.readBytes(), libraryFile())).toBe(0);
    expect(device.crossed.longest).toBeLessThan(3 * 1024 * 1024);
  });

  it("opens the app's own library, then the same copy on the next start without the server", async () => {
    const device = phone();
    expect(await device.start().openKept("token", "key")).toBeNull();
    await device.start().open("token", "key");
    expect(server.asked).toEqual(["dodo"]);
    expect(device.find("dodo.library.sqlite")).toBeDefined();
    expect([...device.items]).toEqual([["dodo.library.offlineCopy", "1"]]);

    const next = device.start();
    expect(await next.openKept("token", "key")).toEqual({ snapshotVersion: 1 });
    expect(await textOf(next)).toBe("library 1");
    expect(server.asked).toHaveLength(1);
  });

  // #9020: a book tapped while another device's save was swapped in answered "This book didn't open".
  it("a newer library is written with the open one still readable, then swapped in while everyone waits for it", async () => {
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    server.version = 2;
    const reached = Promise.withResolvers<void>();
    const writing = Promise.withResolvers<void>();
    const swapReached = Promise.withResolvers<void>();
    const swapping = Promise.withResolvers<void>();
    device.gate.write = () => {
      reached.resolve();
      return writing.promise;
    };
    device.gate.move = () => {
      swapReached.resolve();
      return swapping.promise;
    };
    const reopening = copy.reopen();
    await reached.promise;
    expect([copy.isOpen(), copy.version(), await textOf(copy)]).toEqual([true, 1, "library 1"]);
    writing.resolve();
    await swapReached.promise;
    expect(copy.isOpen()).toBe(true);
    const read = textOf(copy);
    swapping.resolve();
    await reopening;
    expect(await read).toBe("library 2");
    expect(copy.version()).toBe(2);
  });

  it("a write cut short leaves the kept copy whole for the next start", async () => {
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    server.version = 2;
    device.gate.write = async () => {
      throw new Error("ENOSPC");
    };
    await expect(copy.reopen()).rejects.toThrow("ENOSPC");
    expect([copy.isOpen(), await textOf(copy)]).toEqual([true, "library 1"]);
    const next = device.start();
    expect(await next.openKept("token", "key")).toEqual({ snapshotVersion: 1 });
    expect(await textOf(next)).toBe("library 1");
  });

  // @req DODO-LIB-08[dodo]
  it("a library this app is too old to read leaves the open copy as it is, now and at the next start", async () => {
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    Object.assign(server, { version: 2, schema: NEWEST_SCHEMA + 1 });
    await expect(copy.reopen()).rejects.toThrow("newer schema");
    expect([copy.version(), await textOf(copy)]).toEqual([1, "library 1"]);
    const next = device.start();
    expect(await next.openKept("token", "key")).toEqual({ snapshotVersion: 1 });
    expect(await textOf(next)).toBe("library 1");
  });

  it("puts the copy back when the change written into it could not be saved", async () => {
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    const undo = await copy.keepAside();
    await copy.run([{ sql: "changed", params: [] }]);
    expect(await textOf(copy)).toBe("changed");
    const closedBefore = device.gate.closed;
    await undo();
    expect(await textOf(copy)).toBe("library 1");
    expect(device.gate.closed).toBe(closedBefore + 1);
  });

  // #9176
  it("the app ending in the middle of a save opens the library from before it at the next start, and only then", async () => {
    const device = phone();
    server.version = 7;
    const copy = device.start();
    await copy.open("token", "key");
    await copy.keepAside();
    await copy.run([{ sql: "unsaved", params: [] }]);

    const next = device.start();
    expect(await next.openKept("token", "key")).toEqual({ snapshotVersion: 7 });
    expect(await textOf(next)).toBe("library 7");
    expect(next.session()).toEqual({ token: "token", libraryKey: "key" });

    await next.keepAside();
    await next.run([{ sql: "saved", params: [] }]);
    // The same start opening its library again leaves its own save alone.
    await next.openKept("token", "key");
    expect(await textOf(next)).toBe("saved");
    next.published(8);
    await vi.waitFor(() => expect([...device.items]).toEqual([["dodo.library.offlineCopy", "8"]]));
    const last = device.start();
    expect(await last.openKept("token", "key")).toEqual({ snapshotVersion: 8 });
    expect(await textOf(last)).toBe("saved");
  });

  it("a library put back is opened under its own version, not under the newer one a save had moved to", async () => {
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    const undo = await copy.keepAside();
    server.version = 2;
    await copy.reopen();
    await undo();
    expect([copy.version(), await textOf(copy)]).toEqual([1, "library 1"]);
    const next = device.start();
    expect(await next.openKept("token", "key")).toEqual({ snapshotVersion: 1 });
  });

  it("sign-out removes the file and its marker, and reads fail from then on", async () => {
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    await copy.remove();
    expect(device.find("dodo.library.sqlite")).toBeUndefined();
    expect(device.items.size).toBe(0);
    expect(copy.session()).toBeNull();
    await expect(textOf(copy)).rejects.toThrow("LIBRARY_NOT_OPEN");
  });

  it("sign-out while a download is being written leaves nothing for the next account", async () => {
    const device = phone();
    const copy = device.start();
    const reached = Promise.withResolvers<void>();
    const writing = Promise.withResolvers<void>();
    device.gate.write = () => {
      reached.resolve();
      return writing.promise;
    };
    const opening = copy.open("token", "key");
    const refused = expect(opening).rejects.toThrow("LIBRARY_REMOVED");
    await reached.promise;
    const removing = copy.remove();
    writing.resolve();
    await Promise.all([refused, removing]);
    expect(copy.isOpen()).toBe(false);
    expect(copy.session()).toBeNull();
    expect(device.disk.size).toBe(0);
    expect(device.items.size).toBe(0);
    expect(await device.start().openKept("token", "key")).toBeNull();
  });

  it("sign-out before the server answers keeps the library off the phone", async () => {
    const device = phone();
    const copy = device.start();
    const refused = expect(copy.open("token", "key")).rejects.toThrow("LIBRARY_REMOVED");
    await copy.remove();
    await refused;
    expect(device.disk.size).toBe(0);
    expect(device.items.size).toBe(0);
  });

  it("sign-out erases the readable copies a cut download and a save leave beside the library", async () => {
    const device = phone();
    const copy = device.start();
    await copy.open("token", "key");
    await copy.keepAside();
    device.disk.set(`${device.find("dodo.library.sqlite")}.download`, "cut short");
    await copy.remove();
    expect(device.disk.size).toBe(0);
  });

  it("tells an account without a library from one that could not be opened", async () => {
    const copy = phone().start();
    server.missing = true;
    await expect(copy.open("token", "key")).rejects.toThrow("LIBRARY_MISSING");
    expect(copy.isMissing()).toBe(true);
    server.missing = false;
    await copy.open("token", "key");
    expect(copy.isMissing()).toBe(false);
  });
});
