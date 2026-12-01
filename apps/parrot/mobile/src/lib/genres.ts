// PAR-GENRE-01, PAR-LIB-07: the catalog's genre list on the phone. Asked once the library opens (after the tickets
// start, META-ANON-02), kept on the phone and asked again weekly (`loadParrotGenreCatalog`). Its index tidies the
// library's genres (aliases, "Rock/Pop", junk) and builds the Genres tab, the genre pages and the search card's Genres.
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { buildParrotGenreIndex, loadParrotGenreCatalog, type ParrotGenreIndex } from "@space/parrot-core";
import { lookupClient } from "./lookup";

const CATALOG_KEY = "parrot.genreCatalog";

let current: ParrotGenreIndex | null = null;
const listeners = new Set<() => void>();

const setIndex = (index: ParrotGenreIndex | null) => {
  current = index;
  for (const listener of [...listeners]) listener();
};

/** Reads the kept list (or asks for it when a week old or missing) and makes it the phone's genre index. */
export const loadPhoneGenreCatalog = async (now = Date.now()): Promise<ParrotGenreIndex | null> => {
  const catalog = await loadParrotGenreCatalog(
    { read: () => AsyncStorage.getItem(CATALOG_KEY), write: (raw) => AsyncStorage.setItem(CATALOG_KEY, raw) },
    async () => (await lookupClient()).musicGenres(),
    now,
    (message) => console.log(`[parrot-genres] ${message}`)
  );
  const index = catalog && catalog.genres.length > 0 ? buildParrotGenreIndex(catalog) : null;
  console.log(`[parrot-genres] index ${index ? `ready, ${catalog?.genres.length} genres` : "empty: genres split on \";\" only"}`);
  setIndex(index);
  return index;
};

/** The genre index for anything outside React (and tests). */
export const phoneGenreIndex = (): ParrotGenreIndex | null => current;

/** Sign-out, and tests: forgets the index (the kept list stays for the next library). */
export const resetPhoneGenreIndex = () => setIndex(null);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The genre index, or null before the catalog's list is in (the library then splits genres on ";" only). */
export const useGenreIndex = (): ParrotGenreIndex | null => useSyncExternalStore(subscribe, phoneGenreIndex, phoneGenreIndex);
