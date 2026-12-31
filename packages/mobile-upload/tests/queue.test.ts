import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUploadQueue, type UploadHandlers, type UploadNetwork, type UploadQueue, type UploadQueueOptions, UploadRestartError } from "../src/queue";

type Meta = { title: string };
type Sent = { keys: string[] };

const MB = 1_000_000;
const wifi: UploadNetwork = { online: true, mobileData: false };
const mobile: UploadNetwork = { online: true, mobileData: true };
const offline: UploadNetwork = { online: false, mobileData: false };

/** The disk: outlives a queue, so a second queue over it is the app started again. */
const createDisk = () => {
  const files = new Map<string, string>();
  return {
    files,
    list: async () => [...files.values()],
    write: async (key: string, value: string) => void files.set(key, value),
    remove: async (key: string) => void files.delete(key),
  };
};

/** The server and the user's library: every stored part and every published song, in order. */
const createServer = () => ({ stored: [] as string[], published: [] as string[] });

const world = () => {
  const disk = createDisk();
  const server = createServer();
  let network = wifi;
  const listeners = new Set<() => void>();
  const released: string[] = [];
  const open = (over: Partial<UploadHandlers<Meta, Sent>> = {}, owner = "ada", filesOf?: UploadQueueOptions<Meta, Sent>["filesOf"]) =>
    createUploadQueue<Meta, Sent>({
      owner,
      filesOf,
      store: disk,
      network: { get: () => network, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) },
      releaseFile: async (file) => void released.push(file.uri),
      handlers: {
        send: async (item, { part, signal }) => {
          const keys: string[] = [];
          for (const n of [0, 1, 2]) {
            keys.push(
              await part(`${item.file.name}/${n}`, async () => {
                await new Promise((r) => setTimeout(r, 100));
                if (signal.aborted) throw new Error("aborted");
                if (!network.online) throw new Error("Network request failed");
                server.stored.push(`${item.file.name}/${n}`);
                return `key:${item.file.name}/${n}`;
              })
            );
          }
          return { keys };
        },
        publish: async (items) => {
          server.published.push(...items.map((i) => i.file.name));
          return { alreadyThere: [] };
        },
        ...over,
      },
    });
  const start = async (over: Partial<UploadHandlers<Meta, Sent>> = {}, owner = "ada") => {
    const queue = open(over, owner);
    await queue.load();
    return queue;
  };
  const setNetwork = (next: UploadNetwork) => {
    network = next;
    for (const fn of [...listeners]) fn();
  };
  return { disk, server, open, start, setNetwork, released };
};

const files = (count: number, size = MB) =>
  Array.from({ length: count }, (_, i) => ({ file: { uri: `content://${i}`, name: `song${i}`, size }, bytes: size, meta: { title: `Song ${i}` } }));

const only = (queue: UploadQueue<Meta, Sent>) => {
  const [batch] = queue.snapshot().batches;
  if (!batch) throw new Error("no batch");
  return batch;
};
const settle = (ms = 60_000) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("upload queue @req INGS-RESUME-01", () => {
  it("sends every part once, publishes every file once, then forgets the import", async () => {
    const w = world();
    const queue = await w.start();
    await queue.add({ items: files(10) });
    await settle();
    expect([...w.server.published].sort()).toEqual(files(10).map((f) => f.file.name).sort());
    expect(w.server.stored).toHaveLength(30);
    expect(only(queue)).toMatchObject({ ended: true, done: 10, total: 10, sentBytes: 10 * MB, setAside: [] });
    expect(w.disk.files.size).toBe(0);
    expect(w.released).toHaveLength(10);
  });

  it("counts apart the files the library already had, also after the app was closed @bugfix @regression-proof", async () => {
    const w = world();
    const publish: UploadHandlers<Meta, Sent>["publish"] = async (items) => {
      if (items.some((i) => i.file.name === "song2")) throw new Error("file_unreadable");
      return { alreadyThere: items.filter((i) => i.file.name === "song0").map((i) => i.id) };
    };
    const first = await w.start({ publish });
    await first.add({ items: files(3) });
    await settle();
    expect(only(first)).toMatchObject({ ended: true, done: 2, alreadyThere: 1, setAside: [{ file: { name: "song2" } }] });
    first.stop();
    expect(only(await w.start({ publish }))).toMatchObject({ ended: true, done: 2, alreadyThere: 1 });
  });

  it("a network cut halfway pauses, then goes on by itself without sending a finished part again", async () => {
    const w = world();
    const queue = await w.start();
    await queue.add({ items: files(6) });
    await settle(150);
    w.setNetwork(offline);
    await settle(10 * 60_000);
    expect(only(queue)).toMatchObject({ hold: "connection", ended: false, setAside: [] });
    w.setNetwork(wifi);
    await settle();
    expect([...w.server.stored].sort()).toEqual(files(6).flatMap((f) => [0, 1, 2].map((n) => `${f.file.name}/${n}`)).sort());
    expect([...w.server.published].sort()).toEqual(files(6).map((f) => f.file.name));
  });

  it("the app killed halfway resumes at the next start from the finished parts", async () => {
    const w = world();
    const first = await w.start();
    await first.add({ items: files(3) });
    await settle(250);
    first.stop();
    const before = w.server.stored.length;
    expect(before).toBeGreaterThan(0);
    const second = await w.start();
    expect(only(second)).toMatchObject({ total: 3 });
    await settle();
    expect(new Set(w.server.stored).size).toBe(9);
    expect(w.server.stored).toHaveLength(9);
    expect([...w.server.published].sort()).toEqual(["song0", "song1", "song2"]);
  });

  it("parts stored half a day ago or more are sent again: another device may have cleaned them", async () => {
    const w = world();
    const first = await w.start();
    await first.add({ items: files(1) });
    await settle(150);
    first.stop();
    expect(w.server.stored).toEqual(["song0/0"]);
    await settle(13 * 3_600_000);
    const second = await w.start();
    await settle();
    expect(w.server.stored).toEqual(["song0/0", "song0/0", "song0/1", "song0/2"]);
    expect(w.server.published).toEqual(["song0"]);
    expect(only(second)).toMatchObject({ done: 1, setAside: [] });
  });

  it("a file sent half a day ago but not yet in the library is sent again before it is added", async () => {
    const w = world();
    const first = await w.start({ publish: () => new Promise(() => {}) });
    await first.add({ items: files(1) });
    await settle(5_000);
    first.stop();
    await settle(13 * 3_600_000);
    await w.start();
    await settle();
    expect(w.server.stored).toHaveLength(6);
    expect(w.server.published).toEqual(["song0"]);
  });

  it("a library entry still being written after half a day does not send its file again", async () => {
    const w = world();
    const queue = await w.start({ publish: () => new Promise((resolve) => setTimeout(() => resolve({ alreadyThere: [] }), 14 * 3_600_000)) });
    await queue.add({ items: files(1) });
    await settle(13 * 3_600_000);
    w.setNetwork(wifi);
    await settle(2 * 3_600_000);
    expect(w.server.stored).toHaveLength(3);
    expect(only(queue)).toMatchObject({ done: 1 });
  });

  it("an import added while the disk is still being read is sent once", async () => {
    const w = world();
    const queue = w.open();
    const list = w.disk.list;
    w.disk.list = async () => {
      await new Promise((r) => setTimeout(r, 150));
      return list();
    };
    const loading = queue.load();
    const adding = queue.add({ items: files(2) });
    await settle();
    await Promise.all([loading, adding]);
    expect([...w.server.stored].sort()).toEqual(files(2).flatMap((f) => [0, 1, 2].map((n) => `${f.file.name}/${n}`)));
    expect([...w.server.published].sort()).toEqual(["song0", "song1"]);
    expect(only(queue)).toMatchObject({ ended: true, done: 2 });
  });

  it("killed between the last part and the library entry, the next start only publishes", async () => {
    const w = world();
    const first = await w.start({ publish: () => new Promise(() => {}) });
    await first.add({ items: files(2) });
    await settle(5_000);
    first.stop();
    expect(w.server.stored).toHaveLength(6);
    const send = vi.fn();
    await w.start({ send });
    await settle();
    expect(send).not.toHaveBeenCalled();
    expect([...w.server.published].sort()).toEqual(["song0", "song1"]);
  });

  it("retries a failing server without limit and never sets the file aside for it", async () => {
    const w = world();
    let refusals = 40;
    const queue = await w.start({
      send: async () => {
        if (refusals-- > 0) throw Object.assign(new Error("bad gateway"), { status: 502 });
        return { keys: [] };
      },
    });
    await queue.add({ items: files(1) });
    await settle(60 * 60_000);
    expect(w.server.published).toEqual(["song0"]);
  });

  it("sets one unreadable file aside after 3 tries while the others finish, and a retry sends it", async () => {
    const w = world();
    let broken = true;
    const tries: string[] = [];
    const queue = await w.start({
      send: async (item) => {
        tries.push(item.file.name);
        if (item.file.name === "song1" && broken) throw new Error("file_unreadable");
        return { keys: [] };
      },
    });
    const id = await queue.add({ items: files(4) });
    await settle();
    expect(only(queue)).toMatchObject({ ended: true, done: 3, setAside: [{ file: { name: "song1" }, error: "file_unreadable" }] });
    expect(tries.filter((t) => t === "song1")).toHaveLength(3);
    broken = false;
    await queue.retry(id);
    await settle();
    expect([...w.server.published].sort()).toEqual(["song0", "song1", "song2", "song3"]);
    expect(only(queue).setAside).toEqual([]);
  });

  it("one song the library refuses does not hold back the songs published with it", async () => {
    const w = world();
    const queue = await w.start({
      publish: async (items) => {
        if (items.some((i) => i.file.name === "song2")) throw new Error("bad_song");
        w.server.published.push(...items.map((i) => i.file.name));
        return { alreadyThere: [] };
      },
    });
    await queue.add({ items: files(4) });
    await settle();
    expect([...w.server.published].sort()).toEqual(["song0", "song1", "song3"]);
    expect(only(queue).setAside.map((i) => i.file.name)).toEqual(["song2"]);
  });

  it.each([
    ["quota", Object.assign(new Error("TUNNEL_UPLOAD_ACK_FAILED:upload_quota_exceeded"), { status: 507 })],
    ["sign-in", Object.assign(new Error("unauthorized"), { status: 401 })],
  ] as const)("a %s refusal holds the import until the app says to go on", async (hold, error) => {
    const w = world();
    let refuse = true;
    const queue = await w.start({
      send: async () => {
        if (refuse) throw error;
        return { keys: [] };
      },
    });
    await queue.add({ items: files(5) });
    await settle(60 * 60_000);
    expect(only(queue)).toMatchObject({ hold, ended: false, setAside: [] });
    refuse = false;
    queue.resume();
    await settle();
    expect(w.server.published).toHaveLength(5);
  });

  it.each([
    ["409 object", Object.assign(new Error("guarantee_withdrawal_pending"), { status: 409, payload: { error: "guarantee_withdrawal_pending" } })],
    ["bare code", new Error("guarantee_withdrawal_pending")],
    ["wrapped code", new Error("TUNNEL_UPLOAD_ACK_FAILED:guarantee_withdrawal_pending")],
  ])("@req ACCT-PLAN-13 uploads paused until the refund hold the import, with no file sent again on its own: %s", async (_label, error) => {
    const w = world();
    let refuse = true;
    let sends = 0;
    const queue = await w.start({
      send: async () => {
        sends += 1;
        if (refuse) throw error;
        return { keys: [] };
      },
    });
    await queue.add({ items: files(5) });
    await settle();
    const first = sends;
    await settle(60 * 60_000);
    expect(sends).toBe(first);
    expect(only(queue)).toMatchObject({ hold: "paused", ended: false, setAside: [] });
    refuse = false;
    queue.resume();
    await settle();
    expect(w.server.published).toHaveLength(5);
  });

  it("a restart asked for at publication sends the file again from nothing", async () => {
    const w = world();
    let stale = true;
    const queue = await w.start({
      publish: async (items) => {
        if (stale) {
          stale = false;
          throw new UploadRestartError("library_key_changed");
        }
        w.server.published.push(...items.map((i) => i.file.name));
        return { alreadyThere: [] };
      },
    });
    await queue.add({ items: files(1) });
    await settle();
    expect(w.server.stored).toHaveLength(6);
    expect(w.server.published).toEqual(["song0"]);
  });

  it("keeps one account's import away from another account on the same phone", async () => {
    const w = world();
    const ada = await w.start();
    await ada.add({ items: files(2) });
    ada.stop();
    const bob = await w.start({}, "bob");
    await settle();
    expect(bob.snapshot().batches).toEqual([]);
    expect(w.server.published).toEqual([]);
    bob.stop();
    await w.start();
    await settle();
    expect(w.server.published).toHaveLength(2);
  });

  it("removing an import stops it and forgets it", async () => {
    const w = world();
    const queue = await w.start();
    const id = await queue.add({ items: files(3) });
    await settle(50);
    await queue.remove(id);
    await settle();
    expect(w.server.published).toEqual([]);
    expect(w.disk.files.size).toBe(0);
    expect(w.released).toHaveLength(3);
    expect(queue.snapshot().batches).toEqual([]);
  });
});

describe("an import of several files as one @req INGS-RESUME-01", () => {
  const filesOf: UploadQueueOptions<Meta, Sent>["filesOf"] = ({ file }) => [file, { ...file, uri: `${file.uri}/part2` }];

  it("keeps access to every file until it is sent, over a restart, then gives each back", async () => {
    const w = world();
    const first = w.open({}, "ada", filesOf);
    await first.load();
    await first.add({ items: files(1) });
    await settle(150);
    first.stop();
    expect(w.released).toEqual([]);

    const second = w.open({}, "ada", filesOf);
    expect((await second.load()).map(({ uri }) => uri)).toEqual(["content://0", "content://0/part2"]);
    await settle();
    expect(w.server.published).toEqual(["song0"]);
    expect(w.released).toEqual(["content://0", "content://0/part2"]);
  });
});

describe("mobile data @req PAR-UP-17", () => {
  it("an import over 100 MB waits for Wi-Fi", async () => {
    const w = world();
    w.setNetwork(mobile);
    const queue = await w.start();
    await queue.add({ items: files(3, 34 * MB) });
    await settle();
    expect(w.server.stored).toEqual([]);
    expect(only(queue).hold).toBe("wifi");
    w.setNetwork(wifi);
    await settle();
    expect(w.server.published).toHaveLength(3);
  });

  it("an import of 100 MB goes out on mobile data", async () => {
    const w = world();
    w.setNetwork(mobile);
    const queue = await w.start();
    await queue.add({ items: files(2, 50 * MB) });
    await settle();
    expect(w.server.published).toHaveLength(2);
  });

  it("the permission covers one import, and is remembered across a restart", async () => {
    const w = world();
    w.setNetwork(mobile);
    const first = await w.start();
    const allowed = await first.add({ items: files(1, 200 * MB) });
    await first.add({ items: files(1, 300 * MB) });
    await first.allowMobileData(allowed);
    first.stop();
    const second = await w.start();
    await settle();
    expect(w.server.published).toEqual(["song0"]);
    expect(second.snapshot().batches.map((b) => b.hold)).toEqual([null, "wifi"].slice(second.snapshot().batches.length === 2 ? 0 : 1));
  });

  it("leaving Wi-Fi midway stops the big import and keeps what it sent", async () => {
    const w = world();
    const queue = await w.start();
    await queue.add({ items: files(1, 150 * MB) });
    await settle(150);
    w.setNetwork(mobile);
    await settle(10_000);
    expect(w.server.stored).toEqual(["song0/0"]);
    w.setNetwork(wifi);
    await settle();
    expect(w.server.stored).toEqual(["song0/0", "song0/1", "song0/2"]);
  });
});
