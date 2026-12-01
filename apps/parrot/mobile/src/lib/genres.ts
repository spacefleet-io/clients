// PAR-GENRE-01, PAR-LIB-07: the catalog's genre list on the phone. Asked once the library opens (after the tickets
// start, META-ANON-02), kept on the phone and asked again weekly (`loadParrotGenreCatalog`). Its index tidies the
// library's genres (aliases, "Rock/Pop", junk) and builds the Genres tab, the genre pages and the search card's Genres.
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { buildParrotGenreIndex, loadParrotGenreCatalog, type ParrotGenreIndex } from "@space/parrot-core";
import { lookupClient } from "./lookup";
import { phoneGenreIndex, setPhoneGenreIndex, subscribePhoneGenreIndex } from "./genreIndex";

const CATALOG_KEY = "parrot.genreCatalog";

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
  setPhoneGenreIndex(index);
  return index;
};

/** Sign-out, and tests: forgets the index (the kept list stays for the next library). */
export const resetPhoneGenreIndex = () => setPhoneGenreIndex(null);

/** The genre index, or null before the catalog's list is in (the library then splits genres on ";" only). */
export const useGenreIndex = (): ParrotGenreIndex | null => useSyncExternalStore(subscribePhoneGenreIndex, phoneGenreIndex, phoneGenreIndex);
