// The "…" of a Parrot song row (PAR-PLAY-14): which actions, in which order, on every song list (album, artist,
// playlist, the library's Songs, search results) of every Parrot surface (REL-FAM-02). The desktop renderer and the
// web player draw it with icons in packages/ui (the "…" and a right-click on the row), the phone in its bottom sheet
// (the "…" and a long press). Texts come in already translated and what each action does stays with the app; an action
// the app has no handler for is left out, so a surface that cannot edit, delete or keep simply does not list them.
import type { SHELL_EN } from "./shellStrings";

export type ParrotSongActionId =
  | "play-next"
  | "add-to-queue"
  | "add-to-playlist"
  | "go-to-album"
  | "go-to-artist"
  | "keep"
  | "edit"
  | "delete"
  | "remove-from-playlist";

export type ParrotSongAction = {
  id: ParrotSongActionId;
  label: string;
  onSelect: () => void;
  /** Drawn in the danger colour (Delete from library, Remove from this playlist). */
  destructive?: boolean;
  /** A thin line above this action, to set a group apart. */
  separatorBefore?: boolean;
  /** Shown but not pickable: a song kept only because its kept album or playlist holds it. */
  disabled?: boolean;
};

/**
 * Where the row sits. On an album's own page "Go to album" would lead back to the same page, and on an artist's page
 * "Go to artist" too, so each is left out there. In a playlist the last action removes the row from that playlist
 * rather than deleting the song from the library.
 */
export type ParrotSongMenuContext = { kind: "list" } | { kind: "album"; albumId: string } | { kind: "artist"; artistId: string } | { kind: "playlist" };

export type ParrotSongMenuHandlers = {
  /** Puts the song right after the one playing (the top of Up next). */
  onPlayNext?: () => void;
  /** Puts the song at the end of Up next. */
  onAddToQueue?: () => void;
  /** Opens the playlist picker for the song. */
  onAddToPlaylist?: () => void;
  onGoToAlbum?: (albumId: string) => void;
  onGoToArtist?: (artistId: string) => void;
  /**
   * Keep offline (PAR-OFFL-01): `label` is the app's own wording for the song's state (Save offline, or Remove from this
   * computer / phone once kept), since what "here" is differs per app. `held`: kept only with its kept album or playlist,
   * so it says so and cannot be turned off on its own.
   */
  keep?: { label: string; onToggle: () => void; held?: boolean };
  /** Edit details (PAR-META-16). */
  onEdit?: () => void;
  /** Delete from library (PAR-LIB-03); never offered inside a playlist. */
  onDelete?: () => void;
  /** Remove from this playlist (PAR-PL-02); only inside a playlist. */
  onRemoveFromPlaylist?: () => void;
};

/** The song menu's texts of the shared shell strings. */
export type ParrotSongStringKey = Extract<
  keyof typeof SHELL_EN,
  "card.playNext" | "card.addToQueue" | "card.addToPlaylist" | "card.goToAlbum" | "card.goToArtist" | "manage.edit" | "song.deleteFromLibrary" | "playlists.remove"
>;

/**
 * A song row's "…" list, the same order everywhere: Play next, Add to queue, Add to playlist, Go to album, Go to
 * artist, Keep offline, Edit details, then Delete from library (or Remove from this playlist in a playlist).
 */
export function parrotSongActionList(
  t: (key: ParrotSongStringKey) => string,
  song: { albumId?: string | null; artistId?: string | null },
  context: ParrotSongMenuContext,
  handlers: ParrotSongMenuHandlers
): ParrotSongAction[] {
  const items: ParrotSongAction[] = [];
  if (handlers.onPlayNext) items.push({ id: "play-next", label: t("card.playNext"), onSelect: handlers.onPlayNext });
  if (handlers.onAddToQueue) items.push({ id: "add-to-queue", label: t("card.addToQueue"), onSelect: handlers.onAddToQueue });
  if (handlers.onAddToPlaylist) items.push({ id: "add-to-playlist", label: t("card.addToPlaylist"), onSelect: handlers.onAddToPlaylist });

  const albumId = song.albumId || null;
  const artistId = song.artistId || null;
  const goToAlbum = handlers.onGoToAlbum;
  const goToArtist = handlers.onGoToArtist;
  const navigation = items.length;
  if (goToAlbum && albumId && !(context.kind === "album" && context.albumId === albumId)) items.push({ id: "go-to-album", label: t("card.goToAlbum"), onSelect: () => goToAlbum(albumId) });
  if (goToArtist && artistId && !(context.kind === "artist" && context.artistId === artistId)) items.push({ id: "go-to-artist", label: t("card.goToArtist"), onSelect: () => goToArtist(artistId) });
  if (items.length > navigation && navigation > 0) items[navigation]!.separatorBefore = true;

  const library = items.length;
  if (handlers.keep) items.push({ id: "keep", label: handlers.keep.label, onSelect: handlers.keep.onToggle, ...(handlers.keep.held ? { disabled: true } : {}) });
  if (handlers.onEdit) items.push({ id: "edit", label: t("manage.edit"), onSelect: handlers.onEdit });
  if (context.kind === "playlist") {
    if (handlers.onRemoveFromPlaylist) items.push({ id: "remove-from-playlist", label: t("playlists.remove"), onSelect: handlers.onRemoveFromPlaylist, destructive: true });
  } else if (handlers.onDelete) {
    items.push({ id: "delete", label: t("song.deleteFromLibrary"), onSelect: handlers.onDelete, destructive: true });
  }
  if (items.length > library && library > 0) items[library]!.separatorBefore = true;
  return items;
}
