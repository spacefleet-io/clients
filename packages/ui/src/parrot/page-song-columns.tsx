/**
 * PAR-LIB-08 on a page's song list, for the desktop renderer and the web player: an album's, a playlist's and a
 * genre's page get the Songs list's ⚙ column chooser and header sorts (no Filter panel). Each kind of page keeps one
 * choice of columns in the browser's storage, shared by all its pages; the order a header click picks belongs to the
 * open page and goes back to the page's own order when another page opens.
 */
import { useState, useSyncExternalStore } from "react";
import {
  nextParrotPageSongOrder,
  parrotPageSongColumns,
  parseParrotPageSongColumns,
  PARROT_PAGE_SONG_COLUMNS_STORAGE_KEY,
  PARROT_LIBRARY_SORTS,
  type ParrotPageSongColumns,
  type ParrotPageSongList,
  type ParrotSongColumn,
  type ParrotSongFieldDef,
  type ParrotSongOrder,
} from "@space/parrot-core";
import type { ParrotSongColumnsControl } from "./library";
import { parrotSongColumnsControl, type ParrotLibraryToolbarLabels } from "./library-toolbar";

// Every page reads the same value, so a pick on one album shows on the next one at once.
const listeners = new Set<() => void>();
let rawWithoutStorage: string | null = null;
let cached: { raw: string | null; picked: ParrotPageSongColumns } | null = null;
const readPicked = (): ParrotPageSongColumns => {
  const raw = globalThis.localStorage ? globalThis.localStorage.getItem(PARROT_PAGE_SONG_COLUMNS_STORAGE_KEY) : rawWithoutStorage;
  // useSyncExternalStore needs the same object while nothing changed.
  if (!cached || cached.raw !== raw) {
    let parsed: unknown = null;
    try {
      parsed = raw === null ? null : JSON.parse(raw);
    } catch {
      console.warn("[parrot-library] page columns unreadable: defaults", JSON.stringify({ raw }));
    }
    cached = { raw, picked: parseParrotPageSongColumns(parsed) };
  }
  return cached.picked;
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const writeColumns = (list: ParrotPageSongList, columns: ParrotSongColumn[]) => {
  const raw = JSON.stringify({ ...readPicked(), [list]: columns });
  console.info("[parrot-library] page columns", JSON.stringify({ list, columns }));
  if (globalThis.localStorage) globalThis.localStorage.setItem(PARROT_PAGE_SONG_COLUMNS_STORAGE_KEY, raw);
  else rawWithoutStorage = raw;
  for (const listener of listeners) listener();
};

/** One open page's song list: the order its header clicks picked (null: the page's own order) and its columns. */
export type ParrotPageSongListControl = { order: ParrotSongOrder | null; columns: ParrotSongColumnsControl };

/**
 * The page song lists' columns and sorts. `page(list, key)` gives the open page's: `list` names the kind of page (its
 * remembered columns), `key` the page itself ("album:<id>"), whose order lasts while it stays open.
 */
export function useParrotPageSongLists(labels: ParrotLibraryToolbarLabels, songFields: readonly ParrotSongFieldDef[]) {
  const picked = useSyncExternalStore(subscribe, readPicked, readPicked);
  const [open, setOpen] = useState<{ key: string; order: ParrotSongOrder | null } | null>(null);
  const page = (list: ParrotPageSongList, key: string): ParrotPageSongListControl => {
    // Another page opened: the last one's order is forgotten, so coming back shows it in its own order again.
    if (open && open.key !== key) setOpen(null);
    const order = open?.key === key ? open.order : null;
    const columns = parrotSongColumnsControl(
      { sort: PARROT_LIBRARY_SORTS.songs[0], filters: {}, columns: parrotPageSongColumns(picked, list, songFields) },
      // The chooser's pick comes back as the Songs picks it was handed, with the new columns.
      (next) => writeColumns(list, "columns" in next && next.columns ? [...next.columns] : []),
      labels,
      songFields
    );
    return {
      order,
      columns: {
        ...columns,
        sorted: order,
        onSort: (field) => {
          const next = nextParrotPageSongOrder(order, field);
          console.info("[parrot-library] page sort", JSON.stringify({ page: key, order: next }));
          setOpen({ key, order: next });
        },
      },
    };
  };
  return page;
}
