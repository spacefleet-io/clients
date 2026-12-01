/**
 * META-ANON-16: where the renderer's ticket reserve lives. The blob is kept by main (main/metadataTicketsIpc.ts, a
 * file written before each change resolves), not in localStorage, whose late commits brought spent tickets back
 * after a kill or a crash.
 */
import type { KeyValueStorage, SyncStringStorage } from "@space/metadata-client";

/** The preload's `window.sf.metadataTickets`. */
export type MainTicketStore = KeyValueStorage;

/**
 * The reserve's storage: `main` holds the blob. A reserve an older build left in `legacy` (localStorage) is moved
 * to `main` the first time it is read, then deleted there, so an update keeps the tickets it held. Removing (sign-out)
 * clears both.
 */
export const createDesktopTicketStorage = (main: MainTicketStore, legacy: () => SyncStringStorage): KeyValueStorage => ({
  get: async (key) => {
    const stored = await main.get(key);
    if (stored !== null) return stored;
    const old = legacy().getItem(key);
    if (old === null) return null;
    await main.set(key, old);
    legacy().removeItem(key);
    return old;
  },
  set: (key, value) => main.set(key, value),
  remove: async (key) => {
    legacy().removeItem(key);
    await main.remove(key);
  },
});

/** The preload bridge, read at each call (the module may load before the bridge is checked). */
export const preloadTicketStore = (): MainTicketStore => {
  const store = () => {
    const bridge = window.sf?.metadataTickets;
    if (!bridge) throw new Error("[metadata-tickets] the preload exposes no ticket store (window.sf.metadataTickets)");
    return bridge;
  };
  return {
    get: (key) => store().get(key),
    set: (key, value) => store().set(key, value),
    remove: (key) => store().remove(key),
  };
};
