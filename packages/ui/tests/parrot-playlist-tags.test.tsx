// @vitest-environment jsdom
import { Fragment, useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPlaylistEditsLocally, type ParrotPlaylist, type ParrotPlaylistEdit, type ParrotPlaylistLibrary, type ParrotTag } from "@space/parrot-core";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import { ParrotPlaylistTile } from "../src/parrot/playlists";
import { ParrotTagChipLine, useParrotPlaylistTags } from "../src/parrot/playlist-tags";

const log = (msg: string) => console.info(`[parrot-playlist-tags.test] ${msg}`);
Element.prototype.scrollIntoView = () => undefined;

const t = (key: string, vars: Record<string, string> = {}) => {
  const text = (SHELL_EN as Record<string, string>)[key];
  if (!text) throw new Error(`missing string ${key}`);
  return text.replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? `{${name}}`);
};
const playlistCount = (n: number) => (n === 1 ? "1 playlist" : `${n} playlists`);

const playlist = (id: string, name: string, trackIds: string[]): ParrotPlaylist => ({ id, name, trackIds, createdAt: 1, updatedAt: 1 }) as ParrotPlaylist;
const tag = (id: string, name: string, playlistIds: string[], extra: Partial<ParrotTag> = {}): ParrotTag => ({ id, name, pinned: false, usedAt: null, createdAt: 1, updatedAt: 1, playlistIds, ...extra });

/** The Playlists page and a playlist page as an app wires them: the edits apply at once, as the apps' save does. */
function Harness({ start, saves, onPlay }: { start: ParrotPlaylistLibrary; saves: ParrotPlaylistEdit[][]; onPlay: (ids: string[]) => void }) {
  const [library, setLibrary] = useState(start);
  const [page, setPage] = useState<string | null>(null);
  const tags = useParrotPlaylistTags({
    tags: library.tags,
    playlists: library.playlists,
    save: async (edits) => {
      saves.push(edits);
      setLibrary((current) => applyPlaylistEditsLocally(current, edits, 1000 + saves.length));
      return true;
    },
    t,
    playlistCount,
    onPlay,
    onOpenPlaylists: () => setPage(null),
  });
  const open = page ? library.playlists.find((p) => p.id === page) : undefined;
  return (
    <div>
      {open ? (
        <section data-testid="page">
          <h1>{open.name}</h1>
          {tags.pageChips(open)}
          <button type="button" onClick={() => setPage(null)} data-testid="back">
            back
          </button>
        </section>
      ) : (
        <section>
          {tags.bar}
          {tags.mode === "all" ? (
            <>
              <ul data-testid="tiles">
                {tags.shown(library.playlists).map((p) => (
                  <Fragment key={p.id}>
                    <ParrotPlaylistTile id={p.id} name={p.name} detail="" liked={false} onOpen={() => setPage(p.id)} tags={tags.stamps(p.id)} />
                    <li>
                      <button type="button" onClick={() => tags.editTagsItem(p).onSelect()} data-testid={`edit-tags-${p.id}`}>
                        {tags.editTagsItem(p).label}
                      </button>
                    </li>
                  </Fragment>
                ))}
              </ul>
              {tags.noMatch(tags.shown(library.playlists).length)}
            </>
          ) : (
            tags.byTag
          )}
        </section>
      )}
      {tags.dialogs}
    </div>
  );
}

const tileNames = () => screen.queryAllByTestId("playlist-tile").map((tile) => tile.querySelector("p")?.textContent ?? "");
const openTile = (name: string) => fireEvent.click(screen.getAllByTestId("playlist-tile").find((tile) => tile.querySelector("p")?.textContent === name)!);
const flush = () => act(async () => undefined);

/**
 * @level component
 * @why PAR-PL-06: Léa tags "Shim Sham" and "Friday social" with "Lindy hop", picks the "Lindy hop" chip and sees only
 *   those two; in By tag she presses ▶ on "Lindy hop" and both play. A slip here hides playlists behind a filter the
 *   user cannot see, or plays the wrong songs.
 */
describe("Parrot playlist tags (PAR-PL-06)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("makes a tag from a playlist's page, puts it on a second playlist, filters All playlists and plays it from By tag", async () => {
    const saves: ParrotPlaylistEdit[][] = [];
    const onPlay = vi.fn();
    const start: ParrotPlaylistLibrary = {
      playlists: [playlist("pl-friday", "Friday social", ["s2", "s3"]), playlist("pl-gym", "Gym mix", ["s9"]), playlist("pl-shim", "Shim Sham", ["s1", "s2"])],
      tags: [],
    };
    render(<Harness start={start} saves={saves} onPlay={onPlay} />);
    log(`tiles at start (A–Z, as the page orders them): ${JSON.stringify(tileNames())}`);
    expect(screen.queryByTestId("tag-chip-line")).toBeNull();

    openTile("Shim Sham");
    fireEvent.click(screen.getByTestId("playlist-tag-add"));
    fireEvent.change(screen.getByTestId("tag-picker-input"), { target: { value: "  Lindy   hop " } });
    fireEvent.click(screen.getByTestId("tag-picker-make"));
    await flush();
    log(`saves after making the tag: ${JSON.stringify(saves)}`);
    expect(saves[0]).toEqual([expect.objectContaining({ kind: "tag", id: "pl-shim", name: "Lindy hop" })]);
    expect(within(screen.getByTestId("tag-picker-dialog")).getAllByTestId("tag-picker-choice").map((row) => [row.textContent, row.dataset.on])).toEqual([["Lindy hop", "true"]]);
    fireEvent.keyDown(screen.getByTestId("tag-picker-dialog"), { key: "Escape" });
    await flush();
    expect(within(screen.getByTestId("page")).getAllByTestId("playlist-tag-chip").map((chip) => chip.textContent)).toEqual(["Lindy hop"]);

    fireEvent.click(screen.getByTestId("back"));
    openTile("Friday social");
    fireEvent.click(screen.getByTestId("playlist-tag-add"));
    // Typing the name again in another case reuses the tag rather than making a second one.
    fireEvent.change(screen.getByTestId("tag-picker-input"), { target: { value: "lindy HOP" } });
    fireEvent.click(screen.getByTestId("tag-picker-make"));
    await flush();
    log(`saves after the second playlist: ${JSON.stringify(saves)}`);
    const made = saves[0]?.[0];
    if (made?.kind !== "tag") throw new Error("the first save is not a tag edit");
    const lindyId = made.tagId;
    expect(saves[1]).toEqual([{ kind: "tag", id: "pl-friday", tagId: lindyId }]);
    fireEvent.keyDown(screen.getByTestId("tag-picker-dialog"), { key: "Escape" });
    await flush();
    fireEvent.click(screen.getByTestId("back"));

    log(`stamps: ${JSON.stringify(screen.getAllByTestId("playlist-tile-tag").map((s) => s.textContent))}`);
    expect(screen.getAllByTestId("playlist-tile-tag").map((stamp) => stamp.textContent)).toEqual(["Lindy hop", "Lindy hop"]);
    expect(screen.getByTestId("tag-chip-all").textContent).toBe("All tags (1)");
    fireEvent.click(screen.getByTestId("tag-chip"));
    await flush();
    log(`tiles with Lindy hop picked: ${JSON.stringify(tileNames())}`);
    expect(tileNames()).toEqual(["Friday social", "Shim Sham"]);
    expect(saves.at(-1)).toEqual([{ kind: "useTag", tagIds: [lindyId] }]);

    fireEvent.click(screen.getByTestId("playlists-mode-by-tag"));
    const tile = screen.getByTestId("tag-tile");
    log(`by tag tile: ${tile.textContent}`);
    expect(within(tile).getByTestId("tag-tile-count").textContent).toBe("2 playlists");
    fireEvent.click(screen.getByTestId("tag-tile-play"));
    log(`played: ${JSON.stringify(onPlay.mock.calls)}`);
    // The page's order (Friday social, then Shim Sham), each song once.
    expect(onPlay).toHaveBeenCalledWith(["s2", "s3", "s1"]);
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("a By tag tile opens the tag's playlists, the × on a page takes a tag off, and the last one off leaves the tag at 0", async () => {
    const saves: ParrotPlaylistEdit[][] = [];
    const start: ParrotPlaylistLibrary = {
      playlists: [playlist("pl-a", "A", ["s1"]), playlist("pl-b", "B", ["s2"])],
      tags: [tag("tag-chill", "Chill", ["pl-b"]), tag("tag-gym", "Gym", ["pl-a", "pl-b"])],
    };
    render(<Harness start={start} saves={saves} onPlay={vi.fn()} />);
    fireEvent.click(screen.getByTestId("playlists-mode-by-tag"));
    log(`by tag tiles: ${JSON.stringify(screen.getAllByTestId("tag-tile").map((tile) => tile.textContent))}`);
    expect(screen.getAllByTestId("tag-tile").map((tile) => tile.dataset.tagId)).toEqual(["tag-chill", "tag-gym"]);
    fireEvent.click(screen.getAllByTestId("tag-tile")[0]!);
    await flush();
    expect(screen.getByTestId("playlists-mode").dataset.mode).toBe("all");
    log(`tiles after opening Chill: ${JSON.stringify(tileNames())}`);
    expect(tileNames()).toEqual(["B"]);
    expect(screen.getAllByTestId("tag-chip").find((chip) => chip.dataset.tagId === "tag-chill")?.dataset.picked).toBe("true");

    fireEvent.click(screen.getAllByTestId("playlist-tile")[0]!);
    const chill = screen.getAllByTestId("playlist-tag-chip").find((chip) => chip.dataset.tagId === "tag-chill")!;
    fireEvent.click(within(chill).getByTestId("playlist-tag-remove"));
    await flush();
    log(`saves: ${JSON.stringify(saves)}`);
    expect(saves.at(-1)).toEqual([{ kind: "untag", id: "pl-b", tagId: "tag-chill" }]);
    expect(screen.getAllByTestId("playlist-tag-chip").map((chip) => chip.textContent)).toEqual(["Gym"]);
    fireEvent.click(screen.getByTestId("back"));
    // Chill stays with no playlist (Chris 2026-12-01): still picked, so nothing matches and Clear shows them all again.
    log(`tiles after Chill's last playlist: ${JSON.stringify(tileNames())}`);
    expect(tileNames()).toEqual([]);
    expect(screen.getByTestId("tag-chip-all").textContent).toBe("All tags (2)");
    fireEvent.click(screen.getByTestId("playlists-clear-tags"));
    expect(tileNames()).toEqual(["A", "B"]);
    fireEvent.click(screen.getByTestId("tag-chip-all"));
    const chillRow = screen.getAllByTestId("all-tags-row").find((row) => row.dataset.tagId === "tag-chill")!;
    expect(within(chillRow).getByTestId("all-tags-count").textContent).toBe("0 playlists");
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("picking two tags shows only playlists carrying both, and says so with a Clear button when none does", async () => {
    const start: ParrotPlaylistLibrary = {
      playlists: [playlist("pl-a", "A", []), playlist("pl-b", "B", []), playlist("pl-c", "C", [])],
      tags: [tag("t1", "Blues", ["pl-a", "pl-b"]), tag("t2", "Swing", ["pl-b", "pl-c"]), tag("t3", "Tango", ["pl-a"])],
    };
    render(<Harness start={start} saves={[]} onPlay={vi.fn()} />);
    const chip = (id: string) => screen.getAllByTestId("tag-chip").find((c) => c.dataset.tagId === id)!;
    fireEvent.click(chip("t1"));
    fireEvent.click(chip("t2"));
    await flush();
    log(`Blues + Swing: ${JSON.stringify(tileNames())}`);
    expect(tileNames()).toEqual(["B"]);
    fireEvent.click(chip("t3"));
    await flush();
    log(`Blues + Swing + Tango: ${JSON.stringify(tileNames())}`);
    expect(tileNames()).toEqual([]);
    fireEvent.click(screen.getByTestId("playlists-clear-tags"));
    expect(tileNames()).toEqual(["A", "B", "C"]);
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("All tags lists every tag A to Z with a letter index and only the new-tag field; a pin puts the tag first on the line", async () => {
    const saves: ParrotPlaylistEdit[][] = [];
    const start: ParrotPlaylistLibrary = {
      playlists: [playlist("pl-a", "A", [])],
      tags: [tag("t-z", "Zouk", ["pl-a"], { usedAt: 50 }), tag("t-a", "Afro", ["pl-a"]), tag("t-e", "Électro", ["pl-a"]), tag("t-9", "90s", ["pl-a"]), tag("t-b", "Balboa", ["pl-a"], { usedAt: 90 })],
    };
    render(<Harness start={start} saves={saves} onPlay={vi.fn()} />);
    const line = () => screen.getAllByTestId("tag-chip").map((c) => c.textContent);
    log(`line: ${JSON.stringify(line())}`);
    expect(line()).toEqual(["Balboa", "Zouk", "90s", "Afro", "Électro"]);
    fireEvent.click(screen.getByTestId("tag-chip-all"));
    const dialog = screen.getByTestId("all-tags-dialog");
    expect(within(dialog).getAllByRole("textbox").map((box) => box.dataset.testid)).toEqual(["all-tags-new-input"]);
    log(`letters: ${JSON.stringify(within(dialog).getAllByTestId("all-tags-letter").map((l) => l.textContent))}`);
    expect(within(dialog).getAllByTestId("all-tags-letter").map((l) => l.textContent)).toEqual(["#", "A", "B", "E", "Z"]);
    expect(within(dialog).getAllByTestId("all-tags-row").map((r) => r.dataset.tagId)).toEqual(["t-9", "t-a", "t-b", "t-e", "t-z"]);
    fireEvent.click(within(dialog).getAllByTestId("all-tags-letter")[4]!);
    const electro = within(dialog).getAllByTestId("all-tags-pin")[3]!;
    fireEvent.click(electro);
    await flush();
    log(`saves: ${JSON.stringify(saves)}`);
    expect(saves).toEqual([[{ kind: "pinTag", tagId: "t-e", pinned: true }]]);
    expect(within(dialog).getAllByTestId("all-tags-pin")[3]!.dataset.pinned).toBe("true");
    // A row picks the tag, as its chip would.
    fireEvent.click(within(dialog).getAllByTestId("all-tags-row")[1]!);
    await flush();
    expect(saves.at(-1)).toEqual([{ kind: "useTag", tagIds: ["t-a"] }]);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await flush();
    log(`line after pin and pick: ${JSON.stringify(line())}`);
    expect(line()).toEqual(["Électro", "Afro", "Balboa", "Zouk", "90s"]);
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("the chip line shows only the chips that fit its width and keeps All tags (N) at its end", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === "tag-chip-line" ? 300 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === "tag-chip-all-measure" ? 110 : 80;
    });
    const tags = Array.from({ length: 300 }, (_, i) => tag(`t${i}`, `Tag ${String(i).padStart(3, "0")}`, ["pl"], { usedAt: i }));
    render(<ParrotTagChipLine tags={tags} picked={[]} onToggle={vi.fn()} onAllTags={vi.fn()} t={t} />);
    const shown = screen.getAllByTestId("tag-chip").map((c) => c.textContent);
    log(`shown with 300px: ${JSON.stringify(shown)}`);
    // 110 + (8 + 80) × 2 = 286 fits in 300; a third chip would not.
    expect(shown).toEqual(["Tag 299", "Tag 298"]);
    const line = screen.getByTestId("tag-chip-line");
    const visible = [...line.children].filter((child) => !child.hasAttribute("aria-hidden"));
    expect(visible.at(-1)?.textContent).toBe("All tags (300)");
    expect(line.className).toContain("flex-nowrap");
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("All tags makes a tag with no playlist, renames one, merges one onto another after asking, and deletes one after asking", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-0000000000aa");
    const saves: ParrotPlaylistEdit[][] = [];
    const start: ParrotPlaylistLibrary = {
      playlists: [playlist("pl-a", "A", ["s1"]), playlist("pl-b", "B", ["s2"])],
      tags: [tag("t-gym", "Gym", ["pl-a"]), tag("t-run", "Run", ["pl-b"])],
    };
    render(<Harness start={start} saves={saves} onPlay={vi.fn()} />);
    fireEvent.click(screen.getByTestId("tag-chip-all"));
    const dialog = () => screen.getByTestId("all-tags-dialog");
    const rowOf = (name: string) => within(dialog()).getAllByTestId("all-tags-row").find((row) => row.textContent?.includes(name));
    const lineOf = (name: string) => rowOf(name)!.closest("li") as HTMLElement;

    // Make: an empty or taken name (any case) cannot; "Yoga" is made with no playlist.
    const box = within(dialog()).getByTestId("all-tags-new-input");
    fireEvent.change(box, { target: { value: "   " } });
    expect((within(dialog()).getByTestId("all-tags-new-make") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: "GYM" } });
    expect((within(dialog()).getByTestId("all-tags-new-make") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: "  Yoga " } });
    fireEvent.click(within(dialog()).getByTestId("all-tags-new-make"));
    await flush();
    log(`made: ${JSON.stringify(saves)}`);
    expect(saves.at(-1)).toEqual([{ kind: "createTag", tagId: "tag-00000000-0000-4000-8000-0000000000aa", name: "Yoga" }]);
    expect(within(rowOf("Yoga")!).getByTestId("all-tags-count").textContent).toBe("0 playlists");
    expect((box as HTMLInputElement).value).toBe("");

    // Rename Yoga → Stretch: a plain rename.
    fireEvent.click(within(lineOf("Yoga")).getByTestId("all-tags-rename"));
    fireEvent.change(within(dialog()).getByTestId("all-tags-rename-input"), { target: { value: "Stretch" } });
    fireEvent.click(within(dialog()).getByTestId("all-tags-rename-save"));
    await flush();
    expect(saves.at(-1)).toEqual([{ kind: "renameTag", tagId: "tag-00000000-0000-4000-8000-0000000000aa", name: "Stretch" }]);
    expect(rowOf("Stretch")).toBeTruthy();
    expect(rowOf("Yoga")).toBeUndefined();

    // Rename Run onto "gym": asks first; Cancel keeps both, Merge makes them one.
    const before = saves.length;
    fireEvent.click(within(lineOf("Run")).getByTestId("all-tags-rename"));
    fireEvent.change(within(dialog()).getByTestId("all-tags-rename-input"), { target: { value: "gym" } });
    fireEvent.click(within(dialog()).getByTestId("all-tags-rename-save"));
    const merge = screen.getByTestId("all-tags-merge-confirm-dialog");
    log(`merge confirm: ${merge.textContent}`);
    expect(merge.textContent).toContain(t("playlists.mergeTagTitle", { from: "Run", into: "Gym" }));
    expect(merge.textContent).toContain(t("playlists.mergeTagBody", { from: "Run", into: "Gym" }));
    expect(saves).toHaveLength(before);
    fireEvent.click(screen.getByTestId("all-tags-merge-confirm"));
    await flush();
    expect(saves.at(-1)).toEqual([{ kind: "renameTag", tagId: "t-run", name: "gym" }]);
    expect(rowOf("Run")).toBeUndefined();
    expect(within(rowOf("Gym")!).getByTestId("all-tags-count").textContent).toBe("2 playlists");

    // Delete Gym: asks, saying how many playlists carry it; then it comes off both.
    fireEvent.click(within(lineOf("Gym")).getByTestId("all-tags-delete"));
    const confirm = screen.getByTestId("all-tags-delete-confirm-dialog");
    expect(confirm.textContent).toContain(t("playlists.deleteTagTitle", { name: "Gym" }));
    expect(confirm.textContent).toContain(t("playlists.deleteTagBody", { name: "Gym", playlists: "2 playlists" }));
    fireEvent.click(screen.getByTestId("all-tags-delete-confirm"));
    await flush();
    expect(saves.at(-1)).toEqual([{ kind: "deleteTag", tagId: "t-gym" }]);
    expect(rowOf("Gym")).toBeUndefined();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await flush();
    expect(screen.queryAllByTestId("playlist-tile-tag")).toHaveLength(0);
    expect(screen.getByTestId("tag-chip-all").textContent).toBe("All tags (1)");
  });

  // @req PAR-PL-06[parrot,parrot-web-player]
  it("a tile's Edit tags… opens the same picker as ＋ Tag", async () => {
    const saves: ParrotPlaylistEdit[][] = [];
    const start: ParrotPlaylistLibrary = { playlists: [playlist("pl-a", "A", ["s1"])], tags: [tag("t-gym", "Gym", [])] };
    render(<Harness start={start} saves={saves} onPlay={vi.fn()} />);
    expect(screen.getByTestId("edit-tags-pl-a").textContent).toBe(SHELL_EN["playlists.editTags"]);
    fireEvent.click(screen.getByTestId("edit-tags-pl-a"));
    const picker = screen.getByTestId("tag-picker-dialog");
    fireEvent.click(within(picker).getAllByTestId("tag-picker-choice").find((choice) => choice.textContent?.includes("Gym"))!);
    await flush();
    log(`tile picker saves: ${JSON.stringify(saves)}`);
    expect(saves.at(-1)?.[0]).toMatchObject({ kind: "tag", id: "pl-a", tagId: "t-gym" });
    expect(screen.getAllByTestId("playlist-tile-tag").map((stamp) => stamp.textContent)).toEqual(["Gym"]);
  });

});
