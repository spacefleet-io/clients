// Parrot's phone search (UX-PHONE-12): the shared search card over the tabs, through the whole library on the device:
// Artists, Albums, Songs, Genres and Tags. An artist opens its page, an album its page, a genre its page (PAR-LIB-07), a
// song plays (and opens the player); a song
// held down opens the song sheet, with Add to queue (PAR-CARD-02); a tag opens its playlists on the Playlists tab
// (PAR-PL-06).
import React, { useEffect, useMemo, useState } from "react";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Shapes, Tags } from "lucide-react-native";
import { MobileSearchOverlay } from "@space/mobile-shell/components";
import { useTranslation } from "@space/mobile-shell/i18n";
import { buildParrotGenreLibrary, parrotArtistPictureThumbKey, parrotCoverThumbKey } from "@space/parrot-core";
import { shellCountKey } from "@space/parrot-core/shell-strings";
import { phoneSearchStrings } from "@space/shared/searchPaletteStrings";
import { listAlbums, listArtists, listSongs, listTags, type WithCoverKeys } from "../lib/library";
import { buildParrotSearchGroups, type ParrotSearchItem } from "../lib/phoneSearch";
import { useGenreIndex } from "../lib/genres";
import { usePlaylistEditor } from "../state/playlistEditor";
import { usePlaylistTags } from "../state/playlistTags";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";
import { usePlay } from "../state/usePlay";
import { colors } from "../theme";
import { ParrotArt } from "./art";
import type { RootStack } from "./routes";

const ART = 40;

/** `onOpenPlaylists` shows the Playlists tab, where a picked tag opens its playlists. */
export const PhoneSearch = ({ visible, onClose, onOpenPlaylists }: { visible: boolean; onClose: () => void; onOpenPlaylists: () => void }) => {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { library, localChanges } = useSession();
  const playlistTags = usePlaylistTags();
  const { play, queue, error } = usePlay();
  const editor = usePlaylistEditor();
  const openAlbum = (album: WithCoverKeys<{ albumId: string; albumTitle: string; artistName: string }>) =>
    navigation.navigate("Album", {
      albumId: album.albumId,
      title: album.albumTitle,
      artistName: album.artistName,
      cover: { coverObjectKey: album.coverObjectKey, coverThumbObjectKey: album.coverThumbObjectKey },
    });
  const strings = useMemo(() => phoneSearchStrings("parrot", i18n.language), [i18n.language]);
  const version = library.status === "ready" ? library.version : -1;
  // Read only once the search is first opened, then again whenever the library changes.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (visible) setOpened(true);
  }, [visible]);
  const read = useQuery(
    () =>
      version < 0 || !opened
        ? Promise.resolve(null)
        : Promise.all([listArtists(), listAlbums(), listSongs(), listTags()]).then(([artists, albums, songs, tags]) => ({ artists, albums, songs, tags })),
    [version, opened, localChanges]
  );
  const genreIndex = useGenreIndex();
  const genreList = useMemo(
    () => (read.data ? buildParrotGenreLibrary(read.data.albums, read.data.songs, genreIndex).genres : []),
    [read.data, genreIndex]
  );
  // The line under a genre is where it sits ("Electronic › Breakbeat"), else its album count (as the desktop palette).
  const genreNames = useMemo(() => new Map(genreList.map((genre) => [genre.id, genre.name])), [genreList]);
  const groups = useMemo(() => (read.data ? buildParrotSearchGroups({ ...read.data, genres: genreList }) : []), [read.data, genreList]);

  useEffect(() => {
    if (error) console.warn("phone-search.play.failed", JSON.stringify({ error }));
  }, [error]);

  return (
    <MobileSearchOverlay<ParrotSearchItem>
      visible={visible}
      onClose={onClose}
      strings={strings}
      groups={groups}
      loading={read.data === null}
      describe={(item) =>
        item.kind === "artist"
          ? {
              key: item.artist.id,
              title: item.artist.name,
              subtitle: t("parrot.library.albums", { count: item.artist.albumCount }),
              art: <ParrotArt seed={item.artist.id} size={ART} radius={ART / 2} coverKey={parrotArtistPictureThumbKey(item.artist)} />,
            }
          : item.kind === "album"
            ? {
                key: item.album.id,
                title: item.album.title,
                subtitle: [item.album.artistName, item.album.year].filter(Boolean).join(" · "),
                art: <ParrotArt seed={item.album.id} size={ART} radius={6} coverKey={parrotCoverThumbKey(item.album)} />,
              }
            : item.kind === "genre"
              ? {
                  key: `genre:${item.genre.id}`,
                  title: item.genre.name,
                  // Where it sits ("Electronic › Breakbeat"), or for a family its album count.
                  subtitle:
                    item.genre.path.length > 1
                      ? item.genre.path.slice(0, -1).map((id) => genreNames.get(id) ?? id).join(" › ")
                      : t(`shell.${shellCountKey(i18n.language, "album", item.genre.albumCount)}`, { n: item.genre.albumCount }),
                  art: <Shapes size={24} color={colors.accent} />,
                }
            : item.kind === "tag"
              ? {
                  key: `tag:${item.tag.id}`,
                  title: item.tag.name,
                  subtitle: t(`shell.${shellCountKey(i18n.language, "playlist", item.tag.playlistIds.length)}`, { n: item.tag.playlistIds.length }),
                  art: <Tags size={24} color={colors.accent} />,
                }
              : {
                key: item.song.id,
                title: item.song.title,
                subtitle: [item.song.artistName, item.song.albumTitle].filter(Boolean).join(" · "),
                art: <ParrotArt seed={item.song.albumId} size={ART} radius={6} coverKey={parrotCoverThumbKey(item.song)} />,
                // The song sheet the song's row opens, with the way to its album and artist.
                onLongPress: () => {
                  const { song } = item;
                  const { artistId } = song;
                  editor.openSong({ id: song.id, title: song.title, artist: song.artistName ?? undefined }, undefined, {
                    onPlayNext: () => queue([song], "next"),
                    onAddToQueue: () => queue([song], "end"),
                    onGoToAlbum: () => openAlbum(song),
                    onGoToArtist: artistId ? () => navigation.navigate("Artist", { artistId, name: song.artistName ?? "" }) : undefined,
                  });
                },
              }
      }
      onSelect={(item) => {
        if (item.kind === "artist") navigation.navigate("Artist", { artistId: item.artist.id, name: item.artist.name });
        else if (item.kind === "album") openAlbum({ ...item.album, albumId: item.album.id, albumTitle: item.album.title });
        else if (item.kind === "genre") navigation.navigate("Genre", { path: item.genre.path });
        else if (item.kind === "tag") {
          playlistTags.openTag(item.tag.id);
          onOpenPlaylists();
        } else void play([item.song], 0);
      }}
    />
  );
};
