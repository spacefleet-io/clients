// The Sort sheet of a page that lists songs (PAR-LIB-08): the page's own order first, the default and the way back
// ("Recently added" on a playlist that keeps itself up to date, "Track order" on an album, "Playlist order" on a
// playlist), then the Songs tab's named sorts and the orders its Sort sheet has beyond them (`extraSongOrders`). The
// pick is not remembered: the page opens in its own order each time.
import React from "react";
import { useTranslation } from "@space/mobile-shell/i18n";
import { MobileLibraryPills, MobileLibrarySheet, MobileLibrarySheetButtons, MobileLibrarySheetSection } from "@space/mobile-shell/library-row";
import {
  parrotSmartPlaylistSortArrow,
  parrotSongFieldName,
  parrotSongOrderLabelKey,
  sortParrotPageItems,
  withParrotSongFields,
  PARROT_LIBRARY_SORTS,
  type ParrotLibrarySongFacts,
  type ParrotSmartPlaylistSort,
  type ParrotSongFieldDef,
  type ParrotSongOrder,
} from "@space/parrot-core";
import { listSongFields, listSongs } from "../lib/library";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";
import { extraSongOrders } from "./LibraryFilterSheet";

const SORT_LABEL = { "title": "sortTitle", "artist": "sortArtist", "album": "sortAlbum", "year": "sortYear", "duration": "sortDuration" } as const;
const NO_FIELDS: ParrotSongFieldDef[] = [];

type Translate = (key: string, values?: Record<string, string>) => string;

/** The name of one of the sheet's extra orders, e.g. "BPM (lowest first)". */
const songOrderLabel = (order: ParrotSongOrder, songFields: readonly ParrotSongFieldDef[], t: Translate) =>
  t(`shell.${parrotSongOrderLabelKey(order, songFields)}`, { sort: parrotSongFieldName(order.field, songFields, (key) => t(`shell.${key}`)) });

/** The name of the order a page shows, as its pill in the Sort sheet reads: `ownLabel` while in the page's own order. */
export const songSortLabel = (sorted: ParrotSmartPlaylistSort | null, ownLabel: string, songFields: readonly ParrotSongFieldDef[], t: Translate) => {
  if (!sorted) return ownLabel;
  return sorted.order ? songOrderLabel(sorted.order, songFields, t) : t(`shell.library.${SORT_LABEL[sorted.sort]}`);
};

export const SongSortSheet = ({
  visible,
  onClose,
  testID,
  own,
  sorted,
  onSort,
  songFields,
}: {
  visible: boolean;
  onClose: () => void;
  /** Prefix of the sheet's test ids: `<testID>-sheet`, `<testID>-done`, `<testID>-<own.id>`, `<testID>-<sort>`. */
  testID: string;
  /** The page's own order: its pill's label and id. */
  own: { id: string; label: string };
  sorted: ParrotSmartPlaylistSort | null;
  onSort: (sorted: ParrotSmartPlaylistSort | null) => void;
  songFields: readonly ParrotSongFieldDef[];
}) => {
  const { t } = useTranslation();
  return (
    <MobileLibrarySheet
      visible={visible}
      onClose={onClose}
      title={t("shell.library.sort")}
      testID={`${testID}-sheet`}
      footer={<MobileLibrarySheetButtons primary={{ label: t("shell.library.sortDone"), onPress: onClose, testID: `${testID}-done` }} />}
    >
      <MobileLibrarySheetSection label={t("shell.library.sortHeading")} testID={`${testID}-section`}>
        <MobileLibraryPills
          pills={[
            { id: own.id, label: own.label, on: sorted === null, onPress: () => onSort(null), testID: `${testID}-${own.id}` },
            ...PARROT_LIBRARY_SORTS.songs.map((sort) => ({
              id: sort,
              label: songSortLabel({ sort }, own.label, songFields, t),
              on: sorted?.sort === sort && !sorted.order,
              onPress: () => onSort({ sort }),
              testID: `${testID}-${sort}`,
            })),
            ...extraSongOrders(songFields).map((order) => ({
              id: `${order.field}-${order.dir}`,
              label: songOrderLabel(order, songFields, t),
              on: sorted?.order?.field === order.field && sorted.order.dir === order.dir,
              onPress: () => onSort({ sort: PARROT_LIBRARY_SORTS.songs[0], order }),
              testID: `${testID}-${order.field}-${order.dir}`,
            })),
          ]}
        />
      </MobileLibrarySheetSection>
    </MobileLibrarySheet>
  );
};

/**
 * An album's or a playlist's songs in the order picked in its Sort sheet (PAR-LIB-08). The page's rows lack what some
 * sorts read (year, BPM, the user's fields), so the library's songs with their fields are read once the sheet opens or
 * a sort is on; until they are there the page keeps its own order. Ties keep the page's own order and songs with no
 * value go last both ways (`sortParrotPageItems`).
 */
export const usePageSongSort = (sorted: ParrotSmartPlaylistSort | null, needed: boolean) => {
  const { library } = useSession();
  const version = library.status === "ready" ? library.version : -1;
  const facts = useQuery(
    () =>
      !needed
        ? Promise.resolve(null)
        : Promise.all([listSongs(), listSongFields()]).then(([rows, fields]) => ({
            songs: new Map<string, ParrotLibrarySongFacts>(withParrotSongFields(rows, fields).map((song) => [song.id, song])),
            defs: fields.defs,
          })),
    [needed, version]
  );
  const known = facts.data;
  const order = known ? parrotSmartPlaylistSortArrow(sorted) : null;
  return {
    /** The order the page shows now; null while in its own order. */
    order,
    songFields: known?.defs ?? NO_FIELDS,
    sort: <T,>(items: readonly T[], id: (item: T) => string, fallback: (item: T) => ParrotLibrarySongFacts): T[] =>
      sortParrotPageItems(items, order, (item) => known?.songs.get(id(item)) ?? fallback(item)),
  };
};
