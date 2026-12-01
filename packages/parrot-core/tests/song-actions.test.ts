/**
 * @test-id PARROT-CORE-SONG-ACTIONS-001
 * @level unit
 * @why A song row's "…" (PAR-PLAY-14) lists the same actions in the same order on every Parrot surface and page: Play
 *   next, Add to queue, Add to playlist, Go to album, Go to artist, Keep offline, Edit details, then Delete from
 *   library, or Remove from this playlist inside a playlist. Go to album is left out on that album's own page, Go to
 *   artist on that artist's page, and an action the app has no handler for is not listed.
 * @covers packages/parrot-core/src/songActions.ts
 * @req PAR-PLAY-14
 */
import { describe, expect, it } from "bun:test";
import { parrotSongActionList, type ParrotSongMenuHandlers } from "../src/songActions";
import { SHELL_DE, SHELL_EN, SHELL_ES, SHELL_FR, SHELL_NL } from "../src/shellStrings";

const t = (key: keyof typeof SHELL_EN) => SHELL_EN[key];
const song = { albumId: "al1", artistId: "ar1" };

const everything = (calls: string[]): ParrotSongMenuHandlers => ({
  onPlayNext: () => calls.push("next"),
  onAddToQueue: () => calls.push("end"),
  onAddToPlaylist: () => calls.push("playlist"),
  onGoToAlbum: (id) => calls.push(`album:${id}`),
  onGoToArtist: (id) => calls.push(`artist:${id}`),
  keep: { label: "Save offline", onToggle: () => calls.push("keep") },
  onEdit: () => calls.push("edit"),
  onDelete: () => calls.push("delete"),
  onRemoveFromPlaylist: () => calls.push("remove"),
});

const ids = (list: { id: string }[]) => list.map((item) => item.id);

describe("parrotSongActionList", () => {
  it("lists every action in the one order on the library's Songs and in search results", () => {
    const list = parrotSongActionList(t, song, { kind: "list" }, everything([]));
    console.info("[parrot] song actions (list)", ids(list));
    expect(ids(list)).toEqual(["play-next", "add-to-queue", "add-to-playlist", "go-to-album", "go-to-artist", "keep", "edit", "delete"]);
    expect(list.map((item) => item.label)).toEqual(["Play next", "Add to queue", "Add to playlist", "Go to album", "Go to artist", "Save offline", "Edit details", "Delete from library"]);
  });

  it("groups the queue, the way to the song's pages and the library actions apart, the deletion in red", () => {
    const list = parrotSongActionList(t, song, { kind: "list" }, everything([]));
    expect(list.filter((item) => item.separatorBefore).map((item) => item.id)).toEqual(["go-to-album", "keep"]);
    expect(list.filter((item) => item.destructive).map((item) => item.id)).toEqual(["delete"]);
  });

  it("leaves Go to album out on that album's page, but keeps it for a song of another album", () => {
    expect(ids(parrotSongActionList(t, song, { kind: "album", albumId: "al1" }, everything([])))).not.toContain("go-to-album");
    expect(ids(parrotSongActionList(t, { albumId: "al2", artistId: "ar1" }, { kind: "album", albumId: "al1" }, everything([])))).toContain("go-to-album");
  });

  it("leaves Go to artist out on that artist's page", () => {
    const list = parrotSongActionList(t, song, { kind: "artist", artistId: "ar1" }, everything([]));
    console.info("[parrot] song actions (artist page)", ids(list));
    expect(ids(list)).toEqual(["play-next", "add-to-queue", "add-to-playlist", "go-to-album", "keep", "edit", "delete"]);
  });

  it("offers Remove from this playlist inside a playlist, never Delete from library", () => {
    const list = parrotSongActionList(t, song, { kind: "playlist" }, everything([]));
    expect(ids(list)).toEqual(["play-next", "add-to-queue", "add-to-playlist", "go-to-album", "go-to-artist", "keep", "edit", "remove-from-playlist"]);
    expect(list.at(-1)).toMatchObject({ label: "Remove from this playlist", destructive: true });
  });

  it("offers no remove outside a playlist", () => {
    expect(ids(parrotSongActionList(t, song, { kind: "list" }, { onRemoveFromPlaylist: () => {} }))).toEqual([]);
  });

  it("leaves out what the surface cannot do (the web player: no keep, edit or delete)", () => {
    const calls: string[] = [];
    const { keep: _keep, onEdit: _edit, onDelete: _delete, ...web } = everything(calls);
    const list = parrotSongActionList(t, song, { kind: "list" }, web);
    expect(ids(list)).toEqual(["play-next", "add-to-queue", "add-to-playlist", "go-to-album", "go-to-artist"]);
    expect(list.some((item) => item.separatorBefore && item.id === "keep")).toBe(false);
  });

  it("leaves the go-to entries out when the song has no album or artist", () => {
    expect(ids(parrotSongActionList(t, { albumId: null, artistId: "" }, { kind: "list" }, everything([])))).toEqual(["play-next", "add-to-queue", "add-to-playlist", "keep", "edit", "delete"]);
  });

  it("puts no line above the first entry", () => {
    const list = parrotSongActionList(t, song, { kind: "list" }, { onGoToAlbum: () => {}, onEdit: () => {} });
    expect(list.map((item) => [item.id, item.separatorBefore ?? false])).toEqual([
      ["go-to-album", false],
      ["edit", true],
    ]);
  });

  it("runs each entry's own handler, the go-to entries with the song's album and artist", () => {
    const calls: string[] = [];
    const list = parrotSongActionList(t, song, { kind: "list" }, everything(calls));
    for (const item of list) item.onSelect();
    expect(calls).toEqual(["next", "end", "playlist", "album:al1", "artist:ar1", "keep", "edit", "delete"]);
  });

  it("shows the keep wording the app gives (it toggles once the song is kept)", () => {
    const list = parrotSongActionList(t, song, { kind: "list" }, { keep: { label: "Remove from this computer", onToggle: () => {} } });
    expect(list[0]).toMatchObject({ id: "keep", label: "Remove from this computer" });
    expect(list[0]!.disabled).toBeUndefined();
  });

  it("shows a song kept with its album or playlist as such, not pickable", () => {
    const list = parrotSongActionList(t, song, { kind: "list" }, { keep: { label: "Kept with its album or playlist", onToggle: () => {}, held: true } });
    expect(list[0]).toMatchObject({ id: "keep", label: "Kept with its album or playlist", disabled: true });
  });

  it("is translated: French labels come from the shared strings", () => {
    const fr = (key: keyof typeof SHELL_FR) => SHELL_FR[key];
    const list = parrotSongActionList(fr, song, { kind: "list" }, everything([]));
    expect(list[0]!.label).toBe("Lire ensuite");
    expect(list.at(-1)!.label).toBe("Supprimer de la bibliothèque");
  });

  it("names the row's menu after the song in every language", () => {
    const named = { en: SHELL_EN, fr: SHELL_FR, de: SHELL_DE, es: SHELL_ES, nl: SHELL_NL };
    for (const [language, strings] of Object.entries(named)) {
      console.info("[parrot] song.more", language, strings["song.more"]);
      expect(strings["song.more"]).toContain("{title}");
    }
    expect(new Set(Object.values(named).map((strings) => strings["song.more"])).size).toBe(5);
  });
});
