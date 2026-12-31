/**
 * @test-id PARROT-MOBILE-SEARCH-OFFLINE-001
 * @level unit
 * @req PAR-OFFL-04
 * @why Offline, an artist, an album or a song of the phone search that is not on the phone is greyed out and does not
 *   open or play; what is kept, genres and tags stay open, and online nothing is greyed. A song's sheet still opens.
 * @covers apps/parrot/mobile/src/screens/PhoneSearch.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, expect, it, vi } from "vitest";
import type { OfflineReach } from "@space/parrot-core";

const w = vi.hoisted(() => ({ reach: null as unknown }));

vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined }) }));
vi.mock("lucide-react-native", () => ({ Shapes: "Shapes", Tags: "Tags" }));
vi.mock("@space/mobile-shell/components", () => ({ MOBILE_SEARCH_AT_ONCE_MAX: 1000, MobileSearchOverlay: "SearchCard" }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ i18n: { language: "en" }, t: (key: string) => key }) }));
vi.mock("../src/lib/library", () => ({}));
vi.mock("../src/lib/genres", () => ({ useGenreIndex: () => null }));
vi.mock("../src/state/playlistEditor", () => ({ usePlaylistEditor: () => ({ openSong: () => undefined }) }));
vi.mock("../src/state/playlistTags", () => ({ usePlaylistTags: () => ({ openTag: () => undefined }) }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, localChanges: 0 }) }));
vi.mock("../src/state/useQuery", () => ({ useQuery: () => ({ data: null }) }));
vi.mock("../src/state/usePlay", () => ({ usePlay: () => ({ play: async () => undefined, queue: () => undefined, error: null }) }));
vi.mock("../src/theme", () => ({ colors: { accent: "#fff" } }));
vi.mock("../src/screens/art", () => ({ ParrotArt: "ParrotArt" }));
vi.mock("../src/screens/kept", () => ({ useOfflineReach: () => w.reach }));

import { PhoneSearch } from "../src/screens/PhoneSearch";

const item = (kind: string, id: string) =>
  kind === "artist"
    ? { kind, artist: { id, name: id, albumCount: 1 } }
    : kind === "album"
      ? { kind, album: { id, title: id, artistName: "Nova", year: 2001 } }
      : kind === "song"
        ? { kind, song: { id, title: id, artistName: "Nova", albumTitle: "Tides", albumId: "tides", artistId: "nova" } }
        : kind === "genre"
          ? { kind, genre: { id, name: id, path: [id], albumCount: 1 } }
          : { kind, tag: { id, name: id, playlistIds: [] } };

/** The rows the card gets, as [kind, id, unavailable, can be held]. */
const rows = () => {
  let tree: ReactTestRenderer | undefined;
  act(() => void (tree = create(<PhoneSearch visible onClose={() => undefined} onOpenPlaylists={() => undefined} />)));
  const { describe } = tree!.root.find((node) => String(node.type) === "SearchCard").props;
  const shown = [["artist", "kept"], ["artist", "away"], ["album", "kept"], ["album", "away"], ["song", "kept"], ["song", "away"], ["genre", "away"], ["tag", "away"]].map(([kind, id]) => {
    const row = describe(item(kind!, id!));
    return [kind, id, row.unavailable === true, row.onLongPress !== undefined];
  });
  act(() => tree!.unmount());
  return shown;
};

beforeEach(() => void Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true));

// @bugfix @regression-proof (#9064): offline, the search opened and tried to play what is not on the phone.
it("greys out only what is not on the phone, and only offline", () => {
  const kept = (id: string) => id === "kept";
  w.reach = { artist: kept, album: kept, song: kept, playlist: () => false } satisfies OfflineReach;
  expect(rows()).toEqual([
    ["artist", "kept", false, false],
    ["artist", "away", true, false],
    ["album", "kept", false, false],
    ["album", "away", true, false],
    ["song", "kept", false, true],
    ["song", "away", true, true],
    ["genre", "away", false, false],
    ["tag", "away", false, false],
  ]);
  w.reach = null;
  expect(rows().filter(([, , unavailable]) => unavailable)).toEqual([]);
});
