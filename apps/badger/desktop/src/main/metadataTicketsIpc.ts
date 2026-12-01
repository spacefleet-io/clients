/**
 * META-ANON-16: the renderer's ticket reserve is stored by the main process, in `<userData>/metadata-tickets/`.
 *
 * Chromium commits localStorage to disk later and in batches, so a killed or crashed app lost the removals of the
 * tickets it had just spent: the next start held them again, and every lookup it made with one was refused
 * (`reused_token`). `createFileKeyValueStorage` writes each change to a temp file renamed over the blob before the
 * call resolves, so a ticket handed out is gone from disk even if the process dies the next instant.
 */
import type { IpcMain } from "electron";
import { join } from "node:path";
import { RESERVE_STORAGE_KEY, type KeyValueStorage } from "@space/metadata-client";
import { createFileKeyValueStorage } from "@space/metadata-client/fileStorage";
import { METADATA_TICKETS_IPC } from "../shared/metadataTicketsIpc";

/** The reserve's file store; signing out removes the blob (the renderer's `stop`). */
export const createMetadataTicketsStorage = (userDataDir: string): KeyValueStorage =>
  createFileKeyValueStorage(join(userDataDir, "metadata-tickets"));

/** The renderer may only touch the reserve's own key: these channels are no general file store. */
const reserveKey = (key: unknown): string => {
  if (key !== RESERVE_STORAGE_KEY) throw new Error(`[metadata-tickets] refused key ${JSON.stringify(key)}`);
  return key;
};

/**
 * Calls run one after another in the order the window sent them: the file store queues its writes but removes at
 * once, so a sign-out's remove sent after a take's set would otherwise land first and the set would bring the blob back.
 */
export const registerMetadataTicketsIpc = (ipcMain: Pick<IpcMain, "handle">, storage: KeyValueStorage): void => {
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(op: () => Promise<T>): Promise<T> => {
    const result = queue.then(op);
    queue = result.catch(() => undefined);
    return result;
  };
  ipcMain.handle(METADATA_TICKETS_IPC.get, (_event, key: unknown) => {
    const checked = reserveKey(key);
    return inOrder(() => storage.get(checked));
  });
  ipcMain.handle(METADATA_TICKETS_IPC.set, (_event, key: unknown, value: unknown) => {
    const checked = reserveKey(key);
    if (typeof value !== "string") throw new Error("[metadata-tickets] value must be a string");
    return inOrder(() => storage.set(checked, value));
  });
  ipcMain.handle(METADATA_TICKETS_IPC.remove, (_event, key: unknown) => {
    const checked = reserveKey(key);
    return inOrder(() => storage.remove(checked));
  });
};
