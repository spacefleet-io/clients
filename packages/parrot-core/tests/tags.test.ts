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
  it("keeps a tag no playlist carries any more: last untag, or its last playlist deleted, leaves it at 0 playlists", () => {
    const library = { playlists: [playlist("a", "Gym"), playlist("b", "Run")], tags: [tag("t1", "Workout", ["a", "b"]), tag("t2", "solo", ["a"])] };
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "untag", id: "a", tagId: "t1" }], context))).toEqual(["tags a [t2]"]);
    const lastUntag = parrotPlaylistEditOps(library, [{ kind: "untag", id: "a", tagId: "t2" }], context);
    console.log("[PARROT-CORE-TAGS-001] last untag", summary(lastUntag));
    expect(summary(lastUntag)).toEqual(["tags a [t1]"]);
    const deleted = parrotPlaylistEditOps(library, [{ kind: "delete", id: "a" }], context);
    console.log("[PARROT-CORE-TAGS-001] delete playlist", summary(deleted));
    expect(summary(deleted)).toEqual(["delete a", "tags a []"]);
    // Untagging a tag the playlist does not carry does nothing; a tag made then taken off in one save stays, with no playlist.
    expect(parrotPlaylistEditOps(library, [{ kind: "untag", id: "b", tagId: "t2" }], context)).toEqual([]);
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "tag", id: "b", tagId: "n", name: "new" }, { kind: "untag", id: "b", tagId: "n" }], context))).toEqual([
      `tag n "new" used`,
      "tags b [t1]",
    ]);
    const local = applyPlaylistEditsLocally(library, [{ kind: "delete", id: "a" }], NOW);
    console.log("[PARROT-CORE-TAGS-001] local after delete", local.tags.map((t) => [t.name, t.playlistIds.length]));
    expect(local.tags.map((t) => [t.id, t.playlistIds])).toEqual([["t2", []], ["t1", ["b"]]]);
  });

  // @req PAR-PL-06
  it("makes a tag with no playlist, once per name ignoring case and accents", () => {
    const library = { playlists: [playlist("a", "Gym")], tags: [tag("t1", "Café", ["a"])] };
    const made = parrotPlaylistEditOps(library, [{ kind: "createTag", tagId: "n", name: "  Lindy   hop " }], context);
    console.log("[PARROT-CORE-TAGS-001] createTag", summary(made));
    expect(summary(made)).toEqual([`tag n "Lindy hop"`]);
    expect(made[0]!.payload).toMatchObject({ usedAt: null, pinned: false });
    expect(parrotPlaylistEditOps(library, [{ kind: "createTag", tagId: "n", name: "CAFE" }], context)).toEqual([]);
    expect(parrotPlaylistEditOps(library, [{ kind: "createTag", tagId: "n", name: "   " }], context)).toEqual([]);
    const local = applyPlaylistEditsLocally(library, [{ kind: "createTag", tagId: "n", name: "Lindy hop" }], NOW);
    expect(local.tags.map((t) => [t.name, t.playlistIds.length])).toEqual([["Café", 1], ["Lindy hop", 0]]);
    // An untagged library gets its first tag op from making a tag, which is what brings in the tag tables (schema 12).
    expect(summary(parrotPlaylistEditOps({ playlists: [], tags: [] }, [{ kind: "createTag", tagId: "x", name: "Gym" }], context))).toEqual([`tag x "Gym"`]);
  });

  // @req PAR-PL-06
  it("renames a tag, keeping its playlists; a rename differing only in case renames too", () => {
    const library = { playlists: [playlist("a", "Gym")], tags: [tag("t1", "workout", ["a"], { pinned: true })] };
    const renamed = parrotPlaylistEditOps(library, [{ kind: "renameTag", tagId: "t1", name: "Cardio" }], context);
    console.log("[PARROT-CORE-TAGS-001] renameTag", summary(renamed));
    expect(summary(renamed)).toEqual([`tag t1 "Cardio" pinned`]);
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "renameTag", tagId: "t1", name: "Workout" }], context))).toEqual([`tag t1 "Workout" pinned`]);
    expect(parrotPlaylistEditOps(library, [{ kind: "renameTag", tagId: "t1", name: "workout" }], context)).toEqual([]);
    expect(parrotPlaylistEditOps(library, [{ kind: "renameTag", tagId: "t1", name: "  " }], context)).toEqual([]);
    expect(parrotPlaylistEditOps(library, [{ kind: "renameTag", tagId: "gone", name: "x" }], context)).toEqual([]);
    const local = applyPlaylistEditsLocally(library, [{ kind: "renameTag", tagId: "t1", name: "Cardio" }], NOW);
    expect(local.tags.map((t) => [t.name, t.playlistIds])).toEqual([["Cardio", ["a"]]]);
  });

  // @req PAR-PL-06
  it("merges a tag renamed onto another tag's name: every playlist carries the one keeping the name", () => {
    const library = {
      playlists: [playlist("a", "Gym"), playlist("b", "Run"), playlist("c", "Walk")],
      tags: [tag("t1", "Lindy", ["a", "b"], { pinned: true, usedAt: 5 }), tag("t2", "Lindy hop", ["b", "c"], { usedAt: 9 })],
    };
    const merged = parrotPlaylistEditOps(library, [{ kind: "renameTag", tagId: "t1", name: "lindy HOP" }], context);
    console.log("[PARROT-CORE-TAGS-001] merge", summary(merged));
    expect(summary(merged)).toEqual([`tag t2 "Lindy hop" pinned`, "tags a [t2]", "tags b [t2]", "tag.delete t1"]);
    expect(merged[0]!.payload).toMatchObject({ usedAt: 9 });
    const local = applyPlaylistEditsLocally(library, [{ kind: "renameTag", tagId: "t1", name: "Lindy hop" }], NOW);
    console.log("[PARROT-CORE-TAGS-001] merged local", local.tags);
    expect(local.tags.map((t) => [t.id, t.name, t.pinned, [...t.playlistIds].sort()])).toEqual([["t2", "Lindy hop", true, ["a", "b", "c"]]]);
  });

  // @req PAR-PL-06
  it("deletes a tag from every playlist, including one with no playlist", () => {
    const library = { playlists: [playlist("a", "Gym"), playlist("b", "Run")], tags: [tag("t1", "Workout", ["a", "b"]), tag("t2", "solo", ["a"]), tag("t3", "empty", [])] };
    const gone = parrotPlaylistEditOps(library, [{ kind: "deleteTag", tagId: "t1" }], context);
    console.log("[PARROT-CORE-TAGS-001] deleteTag", summary(gone));
    expect(summary(gone)).toEqual(["tags a [t2]", "tags b []", "tag.delete t1"]);
    expect(summary(parrotPlaylistEditOps(library, [{ kind: "deleteTag", tagId: "t3" }], context))).toEqual(["tag.delete t3"]);
    expect(parrotPlaylistEditOps(library, [{ kind: "deleteTag", tagId: "nope" }], context)).toEqual([]);
    // Made and deleted in one save: nothing reaches the library.
    expect(parrotPlaylistEditOps(library, [{ kind: "createTag", tagId: "n", name: "x" }, { kind: "deleteTag", tagId: "n" }], context)).toEqual([]);
    const local = applyPlaylistEditsLocally(library, [{ kind: "deleteTag", tagId: "t1" }], NOW);
    expect(local.tags.map((t) => [t.id, t.playlistIds])).toEqual([["t3", []], ["t2", ["a"]]]);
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
