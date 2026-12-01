// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-PLAYLIST-TILE-MENU-001
 * @level component
 * @req PAR-PL-02
 * @req PAR-PL-06
 * @why Chris (2026-12-01): a playlist tile's "…" on the Playlists page offers "Rename…" and "Delete…", opening the
 *   playlist page's own name dialog and delete confirm; Liked songs has neither, a playlist that keeps itself up to
 *   date has both. A slip here deletes a playlist without asking, or offers to rename Liked songs.
 * @covers packages/ui/src/parrot/playlists.tsx
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { applyPlaylistEditsLocally, type ParrotPlaylist, type ParrotPlaylistEdit, type ParrotPlaylistLibrary } from "@space/parrot-core";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import { useParrotPlaylistEditor } from "../src/parrot/playlists";

const T = "[UI-PARROT-PLAYLIST-TILE-MENU-001]";
const t = (key: string, vars?: Record<string, string | number>) => {
  const text = (SHELL_EN as Record<string, string>)[key];
  if (!text) throw new Error(`missing string ${key}`);
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));
};

const START: ParrotPlaylistLibrary = {
  playlists: [
    { id: "liked-songs", name: "Liked songs", createdAt: 1, updatedAt: 1, trackIds: ["s-1"] },
    { id: "pl-friday", name: "Friday social", createdAt: 1, updatedAt: 1, trackIds: ["s-1"] },
    { id: "pl-fast", name: "Fast swing", createdAt: 1, updatedAt: 1, trackIds: [], filters: { bpm: { min: 150 } } },
  ] as ParrotPlaylist[],
  tags: [],
};

/** The Playlists page as an app wires it: each tile lists its menu items as buttons; the edits apply at once. */
function Harness({ saves }: { saves: ParrotPlaylistEdit[][] }) {
  const [library, setLibrary] = useState(START);
  const editor = useParrotPlaylistEditor({
    playlists: library.playlists,
    save: async (edits) => {
      saves.push(edits);
      setLibrary((current) => applyPlaylistEditsLocally(current, edits, 1000 + saves.length));
      return { ok: true };
    },
    t,
    detail: () => "",
    notify: () => undefined,
  });
  return (
    <div>
      {library.playlists.map((playlist) => (
        <section key={playlist.id} data-testid={`tile-${playlist.id}`} data-name={editor.name(playlist)}>
          {editor.menuItems(playlist).map((item) => (
            <button key={item.id} type="button" onClick={item.onSelect} data-testid={item.testId} data-destructive={item.destructive || undefined}>
              {item.label}
            </button>
          ))}
        </section>
      ))}
      {editor.dialogs}
    </div>
  );
}

const tile = (id: string) => screen.getByTestId(`tile-${id}`);
const itemIn = (id: string, testId: string) => tile(id).querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement | null;
const names = () => screen.getAllByTestId(/^tile-/).map((el) => el.dataset.name);
const flush = () => act(async () => undefined);

describe("[parrot] a playlist tile's … (PAR-PL-02, PAR-PL-06)", () => {
  afterEach(cleanup);

  it("@req PAR-PL-02 Liked songs has no Rename… or Delete…; a playlist and a self-updating one have both", () => {
    render(<Harness saves={[]} />);
    expect(tile("liked-songs").querySelectorAll("button")).toHaveLength(0);
    for (const id of ["pl-friday", "pl-fast"]) {
      expect(itemIn(id, "playlist-menu-rename")?.textContent).toBe("Rename…");
      expect(itemIn(id, "playlist-menu-delete")?.textContent).toBe("Delete…");
      expect(itemIn(id, "playlist-menu-delete")?.dataset.destructive).toBe("true");
    }
  });

  it("@req PAR-PL-02 Rename… opens the page's name dialog with the name, and saves the new one", async () => {
    const saves: ParrotPlaylistEdit[][] = [];
    render(<Harness saves={saves} />);
    fireEvent.click(itemIn("pl-fast", "playlist-menu-rename")!);
    const input = screen.getByTestId("playlist-name-input") as HTMLInputElement;
    expect(input.value).toBe("Fast swing");
    fireEvent.change(input, { target: { value: "Fast and hot" } });
    fireEvent.click(screen.getByTestId("playlist-name-submit"));
    await flush();
    console.info(T, "rename saves", JSON.stringify(saves));
    expect(saves).toEqual([[{ kind: "rename", id: "pl-fast", name: "Fast and hot" }]]);
    expect(names()).toContain("Fast and hot");
  });

  it("@req PAR-PL-02 Delete… asks with the page's words; Cancel keeps it, Delete removes it", async () => {
    const saves: ParrotPlaylistEdit[][] = [];
    render(<Harness saves={saves} />);
    fireEvent.click(itemIn("pl-friday", "playlist-menu-delete")!);
    const confirm = screen.getByTestId("playlist-confirm-dialog");
    console.info(T, "confirm", confirm.textContent);
    expect(confirm.textContent).toContain(t("playlists.deleteTitle", { name: "Friday social" }));
    expect(confirm.textContent).toContain(t("playlists.deleteBody"));
    expect(saves).toHaveLength(0);
    fireEvent.click(screen.getByTestId("playlist-confirm"));
    await flush();
    expect(saves).toEqual([[{ kind: "delete", id: "pl-friday" }]]);
    expect(names()).toEqual(["Liked songs", "Fast swing"]);
  });
});
