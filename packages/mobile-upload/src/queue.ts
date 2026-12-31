// The upload queue of the phone apps (INGS-RESUME-01, PAR-UP-17, DODO-ADD-01). It knows nothing about what it sends: the
// app's `send` prepares, seals and stores one file part by part, and `publish` then adds stored files to the library.
// Every step is on disk before the next one starts, so a killed app or a network cut loses at most the part in flight.
import { UPLOAD_RECHECK_AFTER_MS } from "@space/shared/storageLeftovers";
import { classifyUploadError, type UploadFailure } from "@space/shared/uploadErrors";

/** An import above this waits for Wi-Fi while the phone is on mobile data. */
export const MOBILE_DATA_LIMIT_BYTES = 100_000_000;
const RUNNING_FILES = 2;
const PUBLISH_GROUP = 8;
const PUBLISH_WAIT_MS = 2_000;
const FILE_TRIES = 3;
const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 60_000;
const PROGRESS_EVERY_MS = 250;

export type UploadFile = { uri: string; name: string; size: number };
export type UploadNetwork = { online: boolean; mobileData: boolean };
export type UploadHold = "connection" | "wifi" | "sign-in" | "quota" | "paused";

/** `sent`: every part is stored, only the library entry is missing. */
type ItemState = "waiting" | "sent" | "done" | "set-aside";

export type UploadItem<Meta, Sent> = {
  id: string;
  batchId: string;
  file: UploadFile;
  /** What the file counts for in the progress: its size plus anything made from it. */
  bytes: number;
  meta: Meta;
  state: ItemState;
  /** Name to stored object key of every finished part. */
  parts: Record<string, string>;
  /** When the newest of `parts` was stored; null with none. */
  partsAt: number | null;
  sentBytes: number;
  sent: Sent | null;
  /** Done, with nothing added: the library had this file already. */
  alreadyThere?: boolean;
  tries: number;
  error: string | null;
};

type Batch = { id: string; owner: string; createdAt: number; allowMobileData: boolean; itemIds: string[] };

export type UploadBatchSnapshot<Meta, Sent> = {
  id: string;
  createdAt: number;
  total: number;
  done: number;
  /** How many of `done` added nothing, as the library had them already. */
  alreadyThere: number;
  bytes: number;
  sentBytes: number;
  hold: UploadHold | null;
  ended: boolean;
  setAside: UploadItem<Meta, Sent>[];
};
export type UploadSnapshot<Meta, Sent> = { batches: UploadBatchSnapshot<Meta, Sent>[] };

export type UploadSendContext = {
  signal: AbortSignal;
  /**
   * The stored key of one part: the recorded one when this part was already sent, else what `make` stores. The name must
   * say which bytes it stands for (the file's hash, the key they are sealed with), or old parts mix with new ones.
   */
  part: (name: string, make: () => Promise<string>) => Promise<string>;
  /** Bytes of this file sent so far. */
  progress: (sentBytes: number) => void;
};

export type UploadHandlers<Meta, Sent> = {
  send: (item: UploadItem<Meta, Sent>, context: UploadSendContext) => Promise<Sent>;
  /**
   * Adds sent files to the library. May run again for a file already added, so its ids must come from the content.
   * `alreadyThere`: the ids of the items that added nothing, as the library had them before or a twin beside them added it.
   */
  publish: (items: (UploadItem<Meta, Sent> & { sent: Sent })[], signal: AbortSignal) => Promise<UploadPublished>;
};
export type UploadPublished = { alreadyThere: string[] };

/** One small record per import and per file, each written whole or not at all. */
export type UploadStore = {
  list: () => Promise<string[]>;
  write: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

export type UploadQueueOptions<Meta, Sent> = {
  /** The signed-in account: another account's imports stay on disk, untouched, until it signs in again. */
  owner: string;
  store: UploadStore;
  network: { get: () => UploadNetwork; subscribe: (listener: () => void) => () => void };
  handlers: UploadHandlers<Meta, Sent>;
  /** Every file on disk an item needs, `file` alone by default: an app may send several as one. */
  filesOf?: (item: UploadItem<Meta, Sent>) => UploadFile[];
  /** Gives back a file the queue no longer needs (a private copy, a saved permission). */
  releaseFile: (file: UploadFile) => Promise<void>;
  classify?: (error: unknown) => UploadFailure;
  log?: (message: string, detail?: Record<string, unknown>) => void;
};

/** Thrown by a handler when what was stored no longer fits (the library key or the file changed): send it all again. */
export class UploadRestartError extends Error {}

type Stored<Meta, Sent> = { kind: "batch"; value: Batch } | { kind: "item"; value: UploadItem<Meta, Sent> };

export const createUploadQueue = <Meta, Sent>(options: UploadQueueOptions<Meta, Sent>) => {
  type Item = UploadItem<Meta, Sent>;
  const { owner, store, network, handlers, releaseFile } = options;
  const filesOf = options.filesOf ?? ((item: Item) => [item.file]);
  const classify = options.classify ?? classifyUploadError;
  const log = options.log ?? (() => {});

  const batches = new Map<string, Batch>();
  const items = new Map<string, Item>();
  const running = new Map<string, AbortController>();
  /** Files to leave alone for a while after they failed: id to timer. */
  const resting = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<(snapshot: UploadSnapshot<Meta, Sent>) => void>();

  let stopped = false;
  let hold: "sign-in" | "quota" | "paused" | null = null;
  let connectionTimer: ReturnType<typeof setTimeout> | null = null;
  let connectionWaitMs = RETRY_FIRST_MS;
  let publishing: AbortController | null = null;
  let publishTimer: ReturnType<typeof setTimeout> | null = null;
  let publishDue = false;
  let publishAlone = false;
  let progressTimer: ReturnType<typeof setTimeout> | null = null;
  let writes: Promise<unknown> = Promise.resolve();

  /** Writes follow each other, so an older state of a record never lands on top of a newer one. */
  const inOrder = <T>(write: () => Promise<T>): Promise<T> => {
    const next = writes.then(write);
    writes = next.catch(() => {});
    return next;
  };
  const saveItem = (item: Item) => {
    const text = JSON.stringify({ kind: "item", value: item } satisfies Stored<Meta, Sent>);
    return inOrder(() => store.write(`item-${item.id}`, text));
  };
  const saveBatch = (batch: Batch) => {
    const text = JSON.stringify({ kind: "batch", value: batch } satisfies Stored<Meta, Sent>);
    return inOrder(() => store.write(`batch-${batch.id}`, text));
  };
  /** The import goes first: files without their import are leftovers that `load` deletes. */
  const eraseBatch = (batch: Batch) =>
    inOrder(async () => {
      await store.remove(`batch-${batch.id}`);
      for (const id of batch.itemIds) await store.remove(`item-${id}`);
    });

  const itemsOf = (batch: Batch) => batch.itemIds.flatMap((id) => items.get(id) ?? []);
  const release = (item: Item) => {
    for (const file of filesOf(item)) void releaseFile(file).catch((error) => log("upload.release_failed", { id: item.id, error: String(error) }));
  };

  const waitsForWifi = (batch: Batch) =>
    network.get().mobileData && !batch.allowMobileData && itemsOf(batch).reduce((sum, item) => sum + item.bytes, 0) > MOBILE_DATA_LIMIT_BYTES;
  const connectionLost = () => connectionTimer !== null || !network.get().online;

  const snapshot = (): UploadSnapshot<Meta, Sent> => ({
    batches: [...batches.values()].map((batch) => {
      const all = itemsOf(batch);
      const done = all.filter((item) => item.state === "done");
      const setAside = all.filter((item) => item.state === "set-aside");
      const ended = done.length + setAside.length === all.length;
      return {
        id: batch.id,
        createdAt: batch.createdAt,
        total: all.length,
        done: done.length,
        alreadyThere: done.filter((item) => item.alreadyThere).length,
        bytes: all.reduce((sum, item) => sum + item.bytes, 0),
        sentBytes: all.reduce((sum, item) => sum + (item.state === "done" || item.state === "sent" ? item.bytes : Math.min(item.sentBytes, item.bytes)), 0),
        hold: ended ? null : (hold ?? (connectionLost() ? "connection" : waitsForWifi(batch) && all.some((item) => item.state === "waiting") ? "wifi" : null)),
        ended,
        setAside,
      };
    }),
  });
  const emit = () => {
    if (progressTimer) clearTimeout(progressTimer);
    progressTimer = null;
    if (stopped || !listeners.size) return;
    const now = snapshot();
    for (const listener of [...listeners]) listener(now);
  };
  const emitSoon = () => void (progressTimer ??= setTimeout(emit, PROGRESS_EVERY_MS));

  const connectionFailed = () => {
    if (connectionTimer) return;
    connectionTimer = setTimeout(() => {
      connectionTimer = null;
      pump();
    }, connectionWaitMs);
    connectionWaitMs = Math.min(connectionWaitMs * 2, RETRY_MAX_MS);
  };
  const connectionWorked = () => void (connectionWaitMs = RETRY_FIRST_MS);

  const persist = (item: Item) =>
    saveItem(item).catch((error) => log("upload.record_failed", { id: item.id, error: String(error) }));

  const sendAgain = (item: Item) => Object.assign(item, { state: "waiting", parts: {}, partsAt: null, sent: null, sentBytes: 0 } satisfies Partial<Item>);

  /**
   * STOR-PLACE-06: another device deletes stored parts no library names after a while, so a file paused for long sends
   * them again before the library names them.
   */
  const dropOldParts = () => {
    for (const item of items.values()) {
      if (item.partsAt === null || Date.now() - item.partsAt < UPLOAD_RECHECK_AFTER_MS) continue;
      if (item.state === "waiting" ? running.has(item.id) : item.state !== "sent" || publishing) continue;
      log("upload.parts_too_old", { id: item.id, parts: Object.keys(item.parts).length });
      sendAgain(item);
      void persist(item);
    }
  };

  /** One failure of a file, or of its library entry. Only a failure of the file itself counts against it. */
  const failed = async (item: Item, error: unknown) => {
    const kind = error instanceof UploadRestartError ? "restart" : classify(error);
    log("upload.failed", { id: item.id, kind, error: String(error) });
    if (kind === "connection") return connectionFailed();
    if (kind === "sign-in" || kind === "quota" || kind === "paused") {
      hold = kind;
      return;
    }
    if (kind === "restart") sendAgain(item);
    item.tries += 1;
    if (item.tries >= FILE_TRIES) {
      item.state = "set-aside";
      item.error = error instanceof Error ? error.message : String(error);
    } else {
      const wait = RETRY_FIRST_MS * 2 ** (item.tries - 1);
      resting.set(
        item.id,
        setTimeout(() => {
          resting.delete(item.id);
          pump();
        }, wait)
      );
    }
    await persist(item);
  };

  const send = async (item: Item) => {
    const control = new AbortController();
    const { signal } = control;
    running.set(item.id, control);
    try {
      const sent = await handlers.send(item, {
        signal,
        progress: (sentBytes) => {
          if (signal.aborted) return;
          item.sentBytes = sentBytes;
          emitSoon();
        },
        part: async (name, make) => {
          const known = item.parts[name];
          if (known !== undefined) return known;
          signal.throwIfAborted();
          const key = await make();
          // Stored even if the upload was stopped meanwhile: the server has it, so the next run must not send it again.
          if (items.has(item.id)) {
            item.parts[name] = key;
            item.partsAt = Date.now();
            await persist(item);
          }
          connectionWorked();
          return key;
        },
      });
      if (signal.aborted) return;
      item.sent = sent;
      item.state = "sent";
      await persist(item);
      publishTimer ??= setTimeout(() => {
        publishTimer = null;
        publishDue = true;
        pump();
      }, PUBLISH_WAIT_MS);
    } catch (error) {
      if (!signal.aborted) await failed(item, error);
    } finally {
      running.delete(item.id);
      pump();
    }
  };

  const finish = async (group: Item[]) => {
    for (const item of group) {
      item.state = "done";
      item.error = null;
      release(item);
    }
    for (const batchId of new Set(group.map((item) => item.batchId))) {
      const batch = batches.get(batchId);
      if (!batch) continue;
      if (itemsOf(batch).every((item) => item.state === "done")) await eraseBatch(batch).catch((error) => log("upload.record_failed", { id: batchId, error: String(error) }));
      else await Promise.all(group.filter((item) => item.batchId === batchId).map(persist));
    }
  };

  const publish = async (group: Item[]) => {
    const control = new AbortController();
    publishing = control;
    try {
      const { alreadyThere } = await handlers.publish(group as (Item & { sent: Sent })[], control.signal);
      if (control.signal.aborted) return;
      for (const item of group) item.alreadyThere = alreadyThere.includes(item.id);
      connectionWorked();
      await finish(group.filter((item) => items.has(item.id)));
    } catch (error) {
      if (control.signal.aborted) return;
      const single = group.length === 1 ? group[0] : undefined;
      const kind = error instanceof UploadRestartError ? "restart" : classify(error);
      if (single) await failed(single, error);
      else if (kind === "connection") connectionFailed();
      else if (kind === "sign-in" || kind === "quota" || kind === "paused") hold = kind;
      // One of them is the cause: one by one, only that one is held back.
      else publishAlone = true;
    } finally {
      publishing = null;
      pump();
    }
  };

  /** Starts whatever may run now and stops whatever may not. Called after every change. */
  const pump = () => {
    if (stopped) return;
    const blocked = hold !== null || connectionLost();
    for (const [id, control] of running) {
      const batch = batches.get(items.get(id)?.batchId ?? "");
      if (!batch || hold !== null || !network.get().online || waitsForWifi(batch)) control.abort();
    }
    if (!blocked) {
      dropOldParts();
      let free = RUNNING_FILES - running.size;
      let moreToSend = running.size > 0;
      for (const batch of batches.values()) {
        const waiting = itemsOf(batch).filter((item) => item.state === "waiting" && !running.has(item.id) && !resting.has(item.id));
        if (!waiting.length || waitsForWifi(batch)) continue;
        moreToSend = true;
        for (const item of waiting.slice(0, Math.max(free, 0))) {
          free -= 1;
          void send(item);
        }
      }
      const sent = [...items.values()].filter((item) => item.state === "sent" && !resting.has(item.id));
      if (!sent.length) {
        publishAlone = false;
        publishDue = false;
      } else if (!publishing && (publishDue || publishAlone || !moreToSend || sent.length >= PUBLISH_GROUP)) {
        publishDue = false;
        void publish(sent.slice(0, publishAlone ? 1 : PUBLISH_GROUP));
      }
    }
    emit();
  };

  const wake = () => {
    if (connectionTimer) clearTimeout(connectionTimer);
    connectionTimer = null;
    connectionWaitMs = RETRY_FIRST_MS;
    pump();
  };
  const unsubscribeNetwork = network.subscribe(wake);

  const load = async (): Promise<UploadFile[]> => {
    const stored: Stored<Meta, Sent>[] = [];
    for (const text of await store.list()) {
      try {
        stored.push(JSON.parse(text) as Stored<Meta, Sent>);
      } catch (error) {
        log("upload.record_unreadable", { error: String(error) });
      }
    }
    const known = new Set(stored.flatMap((record) => (record.kind === "batch" ? [record.value.id] : [])));
    const needed: UploadFile[] = [];
    for (const record of stored) {
      if (record.kind !== "item") continue;
      if (!known.has(record.value.batchId)) await inOrder(() => store.remove(`item-${record.value.id}`));
      else if (record.value.state !== "done") needed.push(...filesOf(record.value));
    }
    if (stopped) return needed;
    const mine = stored.flatMap((record) => (record.kind === "batch" && record.value.owner === owner ? [record.value] : []));
    for (const batch of mine.sort((a, b) => a.createdAt - b.createdAt)) batches.set(batch.id, batch);
    for (const record of stored) if (record.kind === "item" && batches.has(record.value.batchId)) items.set(record.value.id, record.value);
    pump();
    return needed;
  };
  let loading: Promise<unknown> = Promise.resolve();

  return {
    /** Reads the imports this account left unfinished and carries on with them. Returns the files still needed on disk. */
    load: () => {
      const reading = load();
      loading = reading.catch(() => {});
      return reading;
    },

    /** Resolves once the import is on disk: from then on it survives a killed app. */
    add: async (input: { items: { file: UploadFile; bytes: number; meta: Meta }[]; allowMobileData?: boolean }): Promise<string> => {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const added = input.items.map(
        (item, index): Item => ({ ...item, id: `${id}-${index}`, batchId: id, state: "waiting", parts: {}, partsAt: null, sentBytes: 0, sent: null, tries: 0, error: null })
      );
      const batch: Batch = { id, owner, createdAt: Date.now(), allowMobileData: input.allowMobileData ?? false, itemIds: added.map((item) => item.id) };
      // `load` would take these half-written records for leftovers, or start them a second time.
      await loading;
      await Promise.all(added.map(saveItem));
      await saveBatch(batch);
      batches.set(id, batch);
      for (const item of added) items.set(item.id, item);
      pump();
      return id;
    },

    allowMobileData: async (batchId: string) => {
      const batch = batches.get(batchId);
      if (!batch) return;
      batch.allowMobileData = true;
      pump();
      await saveBatch(batch);
    },

    /** Sends the set-aside files of an import again. */
    retry: async (batchId: string) => {
      const batch = batches.get(batchId);
      if (!batch) return;
      const again = itemsOf(batch).filter((item) => item.state === "set-aside");
      for (const item of again) Object.assign(item, { state: item.sent ? "sent" : "waiting", tries: 0, error: null } satisfies Partial<Item>);
      pump();
      await Promise.all(again.map(persist));
    },

    /** Stops an import and forgets it, or clears a finished one from the list. */
    remove: async (batchId: string) => {
      const batch = batches.get(batchId);
      if (!batch) return;
      const all = itemsOf(batch);
      batches.delete(batchId);
      for (const item of all) {
        running.get(item.id)?.abort();
        items.delete(item.id);
        if (item.state !== "done") release(item);
      }
      pump();
      await eraseBatch(batch);
    },

    /** The user signed in again, made room or got the refund: carry on. */
    resume: () => {
      hold = null;
      wake();
    },

    snapshot,
    subscribe: (listener: (snapshot: UploadSnapshot<Meta, Sent>) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Sign-out, or the app closing: nothing runs or is written to the library after this. The imports stay on disk. */
    stop: () => {
      stopped = true;
      unsubscribeNetwork();
      for (const timer of [connectionTimer, publishTimer, progressTimer, ...resting.values()]) if (timer) clearTimeout(timer);
      for (const control of running.values()) control.abort();
      publishing?.abort();
    },
  };
};

export type UploadQueue<Meta, Sent> = ReturnType<typeof createUploadQueue<Meta, Sent>>;

export type WatchedUploads<Meta, Sent> = {
  get: () => UploadSnapshot<Meta, Sent>;
  subscribe: (listener: () => void) => () => void;
};

/** The queue as a screen reads it. `onImportEnded` runs once when an import seen under way ends. */
export const watchUploads = <Meta, Sent>(queue: Pick<UploadQueue<Meta, Sent>, "snapshot" | "subscribe">, onImportEnded: () => void): WatchedUploads<Meta, Sent> => {
  let uploads = queue.snapshot();
  const listeners = new Set<() => void>();
  const underWay = new Set<string>();
  queue.subscribe((next) => {
    uploads = next;
    let ended = false;
    for (const batch of next.batches) {
      if (!batch.ended) underWay.add(batch.id);
      else if (underWay.delete(batch.id)) ended = true;
    }
    for (const listener of [...listeners]) listener();
    if (ended) onImportEnded();
  });
  return {
    get: () => uploads,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};
