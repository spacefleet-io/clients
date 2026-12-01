/**
 * @test-id PARROT-CORE-TAGS-001
 * @level unit
 * @why PAR-PL-06: the user makes his own tags and puts any number on a playlist; they live in the encrypted library and
 *      save like playlist changes. One shared piece of logic orders the chip line (pinned, then recently used), filters
 *      All playlists by the picked tags, lists them A–Z with a letter index, plays a tag, and turns tag edits into ops
 *      that only appear when the user really uses tags (so an untagged library keeps its schema, API-VER-01).
 * @covers packages/parrot-core/src/tags.ts packages/parrot-core/src/playlists.ts
 */
import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import type { ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { applyPlaylistEditsLocally, newTagEdit, PARROT_LIKED_PLAYLIST_ID, parrotPlaylistEditOps, readParrotPlaylistLibrary, type ParrotPlaylist } from "../src/playlists";
import {
  buildParrotTags,
  cleanTagName,
  filterPlaylistsByTags,
  findTagByName,
  playlistTags,
  readParrotTags,
  tagLetter,
  tagLineOrder,
  tagsAtoZ,
  tagSongIds,
  type ParrotTag,
} from "../src/tags";

const NOW = Date.UTC(2026, 10, 30, 12);
let counter = 0;
const context = { now: NOW, newId: () => `op-${(counter += 1)}` };
const playlist = (id: string, name: string, trackIds: string[] = []): ParrotPlaylist => ({ id, name, createdAt: 1, updatedAt: 1, trackIds, trackCount: trackIds.length });
const tag = (id: string, name: string, playlistIds: string[], extra: Partial<ParrotTag> = {}): ParrotTag => ({ id, name, pinned: false, usedAt: null, createdAt: 1, updatedAt: 1, playlistIds, ...extra });
const summary = (ops: ParrotLibraryOp[]) =>
  ops.map((op) => {
    switch (op.type) {
      case "tag.upsert":
        return `tag ${op.payload.id} "${op.payload.name}"${op.payload.pinned ? " pinned" : ""}${op.payload.usedAt === NOW ? " used" : ""}`;
      case "tag.delete":
        return `tag.delete ${op.payload.id}`;
      case "playlist_tags.set":
        return `tags ${op.payload.playlistId} [${op.payload.tagIds.join(",")}]`;
      case "playlist.upsert":
        return `upsert ${op.payload.id}`;
      case "playlist.delete":
        return `delete ${op.payload.id}`;
      case "playlist_tracks.set":
        return `set ${op.payload.playlistId} [${op.payload.trackIds.join(",")}]`;
      default:
        return op.type;
    }
  });

describe("playlist tags (shared)", () => {
  // @req PAR-PL-06
  it("reads tags A–Z with the playlists carrying them, and none from a library without the tag tables", () => {
    const db = new Database(":memory:");
    db.run("CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, created_at INTEGER, updated_at INTEGER)");
    db.run("CREATE TABLE playlist_tracks (playlist_id TEXT, track_id TEXT, position INTEGER)");
    db.run("INSERT INTO playlists VALUES ('a', 'Gym', 1, 1), ('b', 'Calm', 2, 2)");
    const all = <T>(sql: string) => db.query(sql).all() as T[];
    expect(readParrotTags(all)).toEqual([]);
    expect(readParrotPlaylistLibrary(all).tags).toEqual([]);

    db.run("CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT, pinned INTEGER, used_at INTEGER, created_at INTEGER, updated_at INTEGER)");
    db.run("CREATE TABLE playlist_tags (playlist_id TEXT, tag_id TEXT)");
    db.run("INSERT INTO tags VALUES ('t1', 'workout', 1, 5, 1, 1), ('t2', 'Chill', 0, NULL, 1, 1)");
    db.run("INSERT INTO playlist_tags VALUES ('a', 't1'), ('b', 't1'), ('b', 't2'), ('gone', 't2')");
    const library = readParrotPlaylistLibrary(all);
    console.log("[PARROT-CORE-TAGS-001] read", library.tags);
    expect(library.tags.map((t) => [t.name, t.pinned, t.usedAt, t.playlistIds])).toEqual([
      ["Chill", false, null, ["b"]],
      ["workout", true, 5, ["a", "b"]],
    ]);
    expect(playlistTags(library.tags, "b").map((t) => t.name)).toEqual(["Chill", "workout"]);
    expect(playlistTags(library.tags, "a").map((t) => t.name)).toEqual(["workout"]);
  });

  // @req PAR-PL-06
  it("cleans names and finds an existing tag ignoring case and accents", () => {
    expect(cleanTagName("  road   trip ")).toBe("road trip");
    expect(cleanTagName(` ${"x".repeat(80)}`)).toHaveLength(40);
    expect(cleanTagName("   ")).toBe("");
    const tags = [tag("t1", "Café", []), tag("t2", "Gym", [])];
    expect(findTagByName(tags, "cafe")?.id).toBe("t1");
    expect(findTagByName(tags, " GYM ")?.id).toBe("t2");
    expect(findTagByName(tags, "run")).toBeUndefined();
    expect(newTagEdit("pl", "gym", tags, () => "new")).toEqual({ kind: "tag", id: "pl", tagId: "t2" });
    expect(newTagEdit("pl", "  Road  trip ", tags, () => "new")).toEqual({ kind: "tag", id: "pl", tagId: "new", name: "Road trip" });
  });

  // @req PAR-PL-06
  it("filters All playlists to those carrying every picked tag", () => {
    const playlists = [playlist("a", "A"), playlist("b", "B"), playlist("c", "C")];
    const tags = [tag("x", "x", ["a", "b"]), tag("y", "y", ["b", "c"])];
    expect(filterPlaylistsByTags(playlists, tags, []).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(filterPlaylistsByTags(playlists, tags, ["x"]).map((p) => p.id)).toEqual(["a", "b"]);
    expect(filterPlaylistsByTags(playlists, tags, ["x", "y"]).map((p) => p.id)).toEqual(["b"]);
    expect(filterPlaylistsByTags(playlists, tags, ["gone"]).map((p) => p.id)).toEqual([]);
  });

  // @req PAR-PL-06
  it("orders the chip line pinned first, then most recently used, then A–Z", () => {
    const tags = [tag("1", "zen", [], { pinned: true }), tag("2", "alpha", [], { pinned: true, usedAt: 1 }), tag("3", "beta", [], { usedAt: 10 }), tag("4", "gamma", [], { usedAt: 20 }), tag("5", "delta", []), tag("6", "chill", [])];
    const order = tagLineOrder(tags).map((t) => t.name);
    console.log("[PARROT-CORE-TAGS-001] chip line", order);
    expect(order).toEqual(["alpha", "zen", "gamma", "beta", "chill", "delta"]);
  });

  // @req PAR-PL-06
  it("groups the A–Z list by letter, accents folded, digits and signs under # first", () => {
    expect(tagLetter("éte")).toBe("E");
    expect(tagLetter("90s")).toBe("#");
    const groups = tagsAtoZ([tag("1", "rock", []), tag("2", "Éte", []), tag("3", "80s", []), tag("4", "electro", []), tag("5", "Ambient", [])]);
    console.log("[PARROT-CORE-TAGS-001] A–Z", groups.map((g) => [g.letter, g.tags.map((t) => t.name)]));
    expect(groups.map((g) => [g.letter, g.tags.map((t) => t.name)])).toEqual([
      ["#", ["80s"]],
      ["A", ["Ambient"]],
      ["E", ["electro", "Éte"]],
      ["R", ["rock"]],
    ]);
  });

  // @req PAR-PL-06
  it("▶ on a tag plays its playlists in page order, each song once", () => {
    const playlists = [playlist("a", "A", ["s1", "s2"]), playlist("b", "B", ["s9"]), playlist("c", "C", ["s2", "s3"])];
    expect(tagSongIds(playlists, { playlistIds: ["c", "a"] })).toEqual(["s1", "s2", "s3"]);
    expect(tagSongIds(playlists, { playlistIds: [] })).toEqual([]);
  });

  // @req PAR-PL-06
  it("makes a tag on a playlist, reuses a same-name tag, and puts an existing tag on another playlist", () => {
    const library = { playlists: [playlist("a", "Gym"), playlist("b", "Run")], tags: [] };
    const made = parrotPlaylistEditOps(library, [{ kind: "tag", id: "a", tagId: "t1", name: " Workout " }, { kind: "tag", id: "b", tagId: "t2", name: "workout" }], context);
    console.log("[PARROT-CORE-TAGS-001] make", summary(made));
    expect(summary(made)).toEqual([`tag t1 "Workout" used`, "tags a [t1]", "tags b [t1]"]);

    const tagged = applyPlaylistEditsLocally(library, [{ kind: "tag", id: "a", tagId: "t1", name: "Workout" }], NOW);
    expect(tagged.tags.map((t) => [t.id, t.name, t.playlistIds, t.usedAt])).toEqual([["t1", "Workout", ["a"], NOW]]);
    const again = parrotPlaylistEditOps(tagged, [{ kind: "tag", id: "b", tagId: "t1" }, { kind: "tag", id: "a", tagId: "t1" }], context);
    expect(summary(again)).toEqual([`tag t1 "Workout" used`, "tags b [t1]"]);
    // A nameless tag edit for a tag the library does not hold (another device dropped it) does nothing.
    expect(parrotPlaylistEditOps(library, [{ kind: "tag", id: "a", tagId: "gone" }], context)).toEqual([]);
    // Tags may go on Liked songs, which is made for it when needed.
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "tag", id: PARROT_LIKED_PLAYLIST_ID, tagId: "t3", name: "mine" }], context))).toEqual([
      `tag t3 "mine" used`,
      `upsert ${PARROT_LIKED_PLAYLIST_ID}`,
      `tags ${PARROT_LIKED_PLAYLIST_ID} [t3]`,
    ]);
  });

  // @req PAR-PL-06
  it("deletes a tag once no playlist carries it: last untag, or its last playlist deleted", () => {
    const library = { playlists: [playlist("a", "Gym"), playlist("b", "Run")], tags: [tag("t1", "Workout", ["a", "b"]), tag("t2", "solo", ["a"])] };
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "untag", id: "a", tagId: "t1" }], context))).toEqual(["tags a [t2]"]);
    const lastUntag = parrotPlaylistEditOps(library, [{ kind: "untag", id: "a", tagId: "t2" }], context);
    console.log("[PARROT-CORE-TAGS-001] last untag", summary(lastUntag));
    expect(summary(lastUntag)).toEqual(["tags a [t1]", "tag.delete t2"]);
    const deleted = parrotPlaylistEditOps(library, [{ kind: "delete", id: "a" }], context);
    console.log("[PARROT-CORE-TAGS-001] delete playlist", summary(deleted));
    expect(summary(deleted)).toEqual(["delete a", "tags a []", "tag.delete t2"]);
    // Untagging a tag the playlist does not carry does nothing; a tag made and dropped in one save never reaches the library.
    expect(parrotPlaylistEditOps(library, [{ kind: "untag", id: "b", tagId: "t2" }], context)).toEqual([]);
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "tag", id: "b", tagId: "n", name: "new" }, { kind: "untag", id: "b", tagId: "n" }], context))).toEqual(["tags b [t1]"]);
    const local = applyPlaylistEditsLocally(library, [{ kind: "delete", id: "a" }], NOW);
    expect(local.tags.map((t) => [t.id, t.playlistIds])).toEqual([["t1", ["b"]]]);
  });

  // @req PAR-PL-06
  it("pins and uses tags without touching any playlist, and an untagged library gets no tag op", () => {
    const library = { playlists: [playlist("a", "Gym")], tags: [tag("t1", "Workout", ["a"])] };
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "pinTag", tagId: "t1", pinned: true }], context))).toEqual([`tag t1 "Workout" pinned`]);
    expect(parrotPlaylistEditOps(library, [{ kind: "pinTag", tagId: "t1", pinned: false }], context)).toEqual([]);
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "useTag", tagIds: ["t1", "gone"] }], context))).toEqual([`tag t1 "Workout" used`]);
    const local = applyPlaylistEditsLocally(library, [{ kind: "pinTag", tagId: "t1", pinned: true }, { kind: "useTag", tagIds: ["t1"] }], NOW);
    expect(local.tags[0]).toMatchObject({ pinned: true, usedAt: NOW, playlistIds: ["a"] });

    const plain = parrotPlaylistEditOps({ playlists: [playlist("a", "Gym")], tags: [] }, [{ kind: "add", id: "a", trackIds: ["s"] }, { kind: "delete", id: "a" }], context);
    expect(plain.some((op) => op.type.startsWith("tag") || op.type === "playlist_tags.set")).toBe(false);
  });

  // @req PAR-PL-06
  it("drops playlist rows for playlists that are gone when building tags", () => {
    expect(buildParrotTags([{ id: "t", name: "x", pinned: 0, usedAt: null, createdAt: 1, updatedAt: 1 }], [{ playlistId: "a", tagId: "t" }, { playlistId: "z", tagId: "t" }, { playlistId: "a", tagId: "t" }], new Set(["a"]))[0]!.playlistIds).toEqual(["a"]);
  });
});
