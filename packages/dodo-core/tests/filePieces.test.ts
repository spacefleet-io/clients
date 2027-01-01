/**
 * @test-id DODO-CORE-PIECES-001
 * @level unit
 * @req DODO-READ-11[dodo]
 * @req DODO-OFFL-02[dodo]
 * @why Any part of a book can be read while the rest is still arriving, as its exact bytes even across two pieces, and a
 *   piece wanted twice is downloaded once. A kept piece is read from the device; a damaged one is fetched again. A refusal is
 *   told at once, a server that never answers is asked again, and a book that was left downloads nothing more.
 * @covers packages/dodo-core/src/filePieces.ts
 */
import { expect, jest, test } from "bun:test";
import { openFilePieces, type Wanted } from "../src/filePieces";

const PIECE = 10;
const PIECE_LIMIT_MS = 120_000;
const BYTES = Uint8Array.from({ length: 45 }, (_, index) => index);
const KEYS = ["p0", "p1", "p2", "p3", "p4"];

/** "Sealed" is the piece with a mark in front, so a damaged one is noticed. */
const seal = (plain: Uint8Array) => new Uint8Array([255, ...plain]);
const sealedPiece = (key: string) => seal(BYTES.subarray(KEYS.indexOf(key) * PIECE, (KEYS.indexOf(key) + 1) * PIECE));

const start = (download: (key: string) => Promise<Uint8Array> = async (key) => sealedPiece(key), beforeKept: () => Promise<void> = async () => {}) => {
  const disk = new Map<string, Uint8Array>();
  const downloads: string[] = [];
  const wanted: Wanted = { stopped: null };
  const pieces = openFilePieces({
    file: { bookId: "book", fileId: "file", sizeBytes: BYTES.length, chunks: KEYS.map((objectKey, index) => ({ objectKey, plainOffset: index * PIECE })) },
    wanted,
    keeping: {
      read: async (key) => disk.get(key) ?? null,
      write: async (key, sealed) => {
        await beforeKept();
        disk.set(key, sealed);
      },
    },
    mayDownload: () => true,
    download: (key) => {
      downloads.push(key);
      return download(key);
    },
    unseal: (sealed) => {
      if (sealed[0] !== 255) throw new Error("damaged");
      return sealed.slice(1);
    },
    log: () => {},
  });
  return { ...pieces, disk, downloads, wanted };
};

test("a part is its exact bytes, from only the pieces it lies in, and stops at the end of the file", async () => {
  const book = start();
  expect(await book.read(8, 14)).toEqual(BYTES.slice(8, 22));
  expect(book.downloads).toEqual(["p0", "p1", "p2"]);
  expect(await book.read(40, 100)).toEqual(BYTES.slice(40));
  expect(await book.read(45, 5)).toEqual(new Uint8Array());
});

test("a part that is here is read while another piece is still on its way", async () => {
  const held = Promise.withResolvers<void>();
  const book = start(async (key) => {
    if (key === "p2") await held.promise;
    return sealedPiece(key);
  });
  const all = book.fetchAll(4, true);
  expect(await book.read(30, 15)).toEqual(BYTES.slice(30));
  expect(book.disk.has("p2")).toBe(false);
  const middle = book.read(20, 10);
  held.resolve();
  expect(await middle).toEqual(BYTES.slice(20, 30));
  await all;
  expect([...book.disk.keys()].sort()).toEqual(KEYS);
  expect([...book.downloads].sort()).toEqual(KEYS);
});

// @bugfix @regression-proof: the pieces a book's page needs arrived one by one among those of the rest of the file.
test("the rest of the file waits while the page asks for its parts", async () => {
  jest.useFakeTimers();
  try {
    const held = new Map(KEYS.map((key) => [key, Promise.withResolvers<void>()]));
    const book = start(async (key) => {
      await held.get(key)!.promise;
      return sealedPiece(key);
    });
    const arrive = async (key: string) => {
      held.get(key)!.resolve();
      for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    };
    const all = book.fetchAll(1, true);
    const first = book.read(40, 5);
    await arrive("p0");
    expect([...book.downloads].sort()).toEqual(["p0", "p4"]);
    await arrive("p4");
    expect(await first).toEqual(BYTES.slice(40));
    // What the page learned from that part makes it ask for the next one a moment later.
    jest.advanceTimersByTime(50);
    const second = book.read(30, 5);
    await arrive("p3");
    expect(await second).toEqual(BYTES.slice(30, 35));
    expect([...book.downloads].sort()).toEqual(["p0", "p3", "p4"]);
    for (let step = 0; step < 20; step += 1) {
      jest.advanceTimersByTime(100);
      await arrive("p1");
      await arrive("p2");
    }
    await all;
    expect([...book.downloads].sort()).toEqual(KEYS);
  } finally {
    jest.useRealTimers();
  }
});

// @bugfix @regression-proof: a book opened in its middle was brought from its first page on, and the pages read next came last.
test("the rest of the file comes from the page being read forward, then back from it", async () => {
  jest.useFakeTimers();
  try {
    const book = start();
    const settle = async (steps: number) => {
      for (let step = 0; step < steps; step += 1) {
        jest.advanceTimersByTime(100);
        for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
      }
    };
    // Its lists are at the end, and its page in the middle.
    const opened = [book.read(40, 5), book.read(20, 5)];
    const all = book.fetchAll(1, true);
    await Promise.all(opened);
    await settle(10);
    await all;
    expect(book.downloads).toEqual(["p4", "p2", "p3", "p1", "p0"]);
  } finally {
    jest.useRealTimers();
  }
});

test("a jump takes the rest of the file along", async () => {
  jest.useFakeTimers();
  try {
    const held = new Map(KEYS.map((key) => [key, Promise.withResolvers<void>()]));
    const book = start(async (key) => {
      await held.get(key)!.promise;
      return sealedPiece(key);
    });
    const settle = async (steps: number) => {
      for (let step = 0; step < steps; step += 1) {
        jest.advanceTimersByTime(100);
        for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
      }
    };
    const all = book.fetchAll(1, true);
    await settle(1);
    expect(book.downloads).toEqual(["p0"]);
    const jump = book.read(30, 5);
    for (const { resolve } of held.values()) resolve();
    await jump;
    await settle(10);
    await all;
    expect(book.downloads).toEqual(["p0", "p3", "p4", "p2", "p1"]);
  } finally {
    jest.useRealTimers();
  }
});

// @req DODO-READ-20[dodo]
// @bugfix @regression-proof: while a chapter was made ready ahead, the rest of the file stood still, and the turns after it waited.
test("a part wanted later comes next among the rest of the file, which goes on meanwhile", async () => {
  jest.useFakeTimers();
  try {
    const held = new Map(KEYS.map((key) => [key, Promise.withResolvers<void>()]));
    const book = start(async (key) => {
      await held.get(key)!.promise;
      return sealedPiece(key);
    });
    const settle = async () => {
      for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    };
    const arrive = async (key: string) => {
      held.get(key)!.resolve();
      await settle();
    };
    const all = book.fetchAll(1, true);
    await settle();
    const later = book.read(30, 5, true);
    await settle();
    // Not one more download beside those of the rest: a page wanted now would wait for it.
    expect(book.downloads).toEqual(["p0"]);
    await arrive("p0");
    expect(book.downloads).toEqual(["p0", "p3"]);
    await arrive("p3");
    expect(await later).toEqual(BYTES.slice(30, 35));
    // No pause, and on from the page being read: not from the part wanted later.
    expect(book.downloads).toEqual(["p0", "p3", "p1"]);
    for (const key of KEYS) await arrive(key);
    await all;
  } finally {
    jest.useRealTimers();
  }
});

// @req DODO-READ-20[dodo]
test("a part wanted later no longer waits for its turn once the page asks for something", async () => {
  jest.useFakeTimers();
  try {
    const held = Promise.withResolvers<void>();
    const book = start(async (key) => {
      if (key === "p0") await held.promise;
      return sealedPiece(key);
    });
    const all = book.fetchAll(1, true);
    const later = book.read(30, 5, true);
    // The reader turned to the chapter being made ready.
    const now = book.read(20, 5);
    expect(await now).toEqual(BYTES.slice(20, 25));
    expect(await later).toEqual(BYTES.slice(30, 35));
    book.wanted.stopped = new Error("left");
    held.resolve();
    await expect(all).rejects.toThrow("left");
  } finally {
    jest.useRealTimers();
  }
});

// @req DODO-READ-20[dodo]
test("a part wanted later is read once the rest of the file has stopped arriving", async () => {
  const refused = Promise.withResolvers<void>();
  const book = start(async (key) => {
    if (key !== "p0") return sealedPiece(key);
    await refused.promise;
    throw Object.assign(new Error("gone"), { status: 404 });
  });
  const all = book.fetchAll(1, true);
  const later = book.read(30, 5, true);
  refused.resolve();
  await expect(all).rejects.toThrow("gone");
  expect(await later).toEqual(BYTES.slice(30, 35));
});

// @bugfix @regression-proof: a comic of 256 pieces was opened with 272 to 290 downloads.
test("a piece that has arrived but is not kept yet is not downloaded again", async () => {
  const slowDisk = Promise.withResolvers<void>();
  const book = start(undefined, () => slowDisk.promise);
  const all = book.fetchAll(4, true);
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
  expect(book.disk.size).toBe(0);
  expect(await book.read(0, 40)).toEqual(BYTES.slice(0, 40));
  slowDisk.resolve();
  await all;
  expect([...book.downloads].sort()).toEqual(KEYS);
});

test("kept pieces are not downloaded again, except a damaged one", async () => {
  const book = start();
  for (const key of KEYS) book.disk.set(key, sealedPiece(key));
  book.disk.set("p1", new Uint8Array([1, 2, 3]));
  expect(await book.read(0, 45)).toEqual(BYTES);
  expect(book.downloads).toEqual(["p1"]);
  expect(book.disk.get("p1")).toEqual(sealedPiece("p1"));
});

test("a refused piece fails a read at once, and ends a download that is not patient", async () => {
  const book = start(() => Promise.reject(Object.assign(new Error("gone"), { status: 404 })));
  await expect(book.read(0, 1)).rejects.toThrow("gone");
  expect(book.downloads).toEqual(["p0"]);
  await expect(book.fetchAll(1, false)).rejects.toThrow("gone");
});

test("a piece whose connection died without a word is asked for again", async () => {
  jest.useFakeTimers();
  try {
    let asked = 0;
    const book = start((key) => {
      asked += 1;
      if (asked === 1) return new Promise(() => {});
      return Promise.resolve(sealedPiece(key));
    });
    const part = book.read(0, 5);
    // Lets the read reach its download, then the time limit its retry.
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    expect(book.downloads).toEqual(["p0"]);
    jest.advanceTimersByTime(PIECE_LIMIT_MS);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    jest.advanceTimersByTime(1_000);
    // The end of the wait before the retry only wakes it: it asks again a turn later.
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    expect(book.downloads).toEqual(["p0", "p0"]);
    expect(await part).toEqual(BYTES.slice(0, 5));
  } finally {
    jest.useRealTimers();
  }
});

test("a book that was left downloads nothing more", async () => {
  const held = Promise.withResolvers<void>();
  const book = start(async (key) => {
    await held.promise;
    return sealedPiece(key);
  });
  const all = book.fetchAll(2, true);
  await Promise.resolve();
  book.wanted.stopped = new Error("closed");
  held.resolve();
  await expect(all).rejects.toThrow("closed");
  expect(book.disk.size).toBe(0);
  expect(book.downloads.length).toBeLessThanOrEqual(2);
  await expect(book.read(0, 1)).rejects.toThrow("closed");
});
