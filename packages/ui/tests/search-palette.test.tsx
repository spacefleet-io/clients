// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFuzzyIndex } from "@space/shared/fuzzySearch";
import { GroupedSearchPalette, SearchPalette, useSearchPaletteShortcut, type SearchPaletteItem } from "../src/search-palette";

const log = (msg: string) => console.info(`[search-palette.test] ${msg}`);

// jsdom has no layout, so no scrollIntoView; the palette scrolls the highlighted row into view.
Element.prototype.scrollIntoView = () => undefined;
const items: SearchPaletteItem[] = [
  { key: "artist:1", kind: "artist", title: "Linnet Park" },
  { key: "album:1", kind: "album", title: "Hollow Signal", subtitle: "Linnet Park", keywords: ["Linnet Park"] },
  { key: "artist:2", kind: "artist", title: "Cloudline" },
  { key: "title:1", kind: "title", title: "Harry Potter and the Philosopher's Stone", keywords: ["Daniel Radcliffe"] },
];
const labels = {
  title: "Search",
  placeholder: "Search your library",
  empty: "Nothing found",
  hint: "Type a name",
  matchedVia: "With",
  kinds: { artist: "Artist", album: "Album", title: "Title" },
};

const rows = () => screen.queryAllByTestId("search-palette-result").map((r) => r.textContent ?? "");

/**
 * @level component
 * @why Chris (2026-11-09 hand-try): the header search button "just opens the library with the search selected. I'd
 *   have expected a modal to have opened with live search as the user types, like alfred". The palette must list
 *   matches on each keystroke, typo-tolerant, move with the arrow keys and open the highlighted one with Enter.
 */
describe("SearchPalette (UX-SEARCH-01)", () => {
  afterEach(cleanup);

  // @req UX-SEARCH-01[badger-desktop,badger-web-player,parrot,parrot-web-player]
  it("lists matches live as the user types 'linnt park', and Enter opens the highlighted one", () => {
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    render(<SearchPalette open onOpenChange={onOpenChange} items={items} labels={labels} onSelect={onSelect} />);
    const input = screen.getByTestId("search-palette-input");
    expect(screen.getByTestId("search-palette-status").textContent).toBe("Type a name");
    fireEvent.change(input, { target: { value: "linnt" } });
    log(`after "linnt": ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("Linnet Park");
    fireEvent.change(input, { target: { value: "linnt park" } });
    log(`after "linnt park": ${JSON.stringify(rows())}`);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain("Artist");
    expect(rows()[1]).toContain("Hollow Signal");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    log(`selected: ${JSON.stringify(onSelect.mock.calls)}`);
    expect(onSelect).toHaveBeenCalledWith(items[1]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  // @req UX-SEARCH-01[badger-desktop,badger-web-player,parrot,parrot-web-player]
  it("draws the highlighted row's subtitle and kind in the accent's own text colour, so they stay readable", () => {
    render(<SearchPalette open onOpenChange={() => undefined} items={items} labels={labels} onSelect={() => undefined} />);
    const input = screen.getByTestId("search-palette-input");
    fireEvent.change(input, { target: { value: "hollow" } });
    const sub = screen.getByTestId("search-palette-subtitle");
    const kind = screen.getByTestId("search-palette-kind");
    log(`active subtitle class: ${sub.className} | kind class: ${kind.className}`);
    expect(sub.className).toContain("text-accent-foreground");
    expect(sub.className).not.toContain("text-muted-foreground");
    expect(kind.className).toContain("text-accent-foreground");
    expect(kind.className).not.toContain("text-muted-foreground");
  });

  // @req UX-SEARCH-01[badger-desktop,badger-web-player,parrot,parrot-web-player]
  it("names the person a title matched through, says when nothing matches, and closes on Esc", () => {
    const onOpenChange = vi.fn();
    render(<SearchPalette open onOpenChange={onOpenChange} items={items} labels={labels} onSelect={() => undefined} />);
    const input = screen.getByTestId("search-palette-input");
    fireEvent.change(input, { target: { value: "daniel radclife" } });
    log(`rows: ${JSON.stringify(rows())}`);
    expect(rows()[0]).toContain("With Daniel Radcliffe");
    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(screen.getByTestId("search-palette-status").textContent).toBe("Nothing found");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  // @req UX-SEARCH-01[badger-desktop,badger-web-player,parrot,parrot-web-player]
  it("opens on Ctrl+K and Cmd+K, not on a plain K", () => {
    const onOpen = vi.fn();
    renderHook(() => useSearchPaletteShortcut(onOpen));
    fireEvent.keyDown(window, { key: "k" });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.keyDown(window, { key: "K", metaKey: true });
    log(`opened ${onOpen.mock.calls.length} times`);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  // @req UX-SEARCH-03[parrot]
  it("opens on Ctrl+F and Cmd+F only when asked (Parrot), and Ctrl+F stays the browser's elsewhere", () => {
    const onOpen = vi.fn();
    const parrot = renderHook(() => useSearchPaletteShortcut(onOpen, true, { find: true }));
    fireEvent.keyDown(window, { key: "f" });
    fireEvent.keyDown(window, { key: "f", ctrlKey: true, shiftKey: true });
    const ctrlF = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true });
    window.dispatchEvent(ctrlF);
    fireEvent.keyDown(window, { key: "F", metaKey: true });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    log(`find: opened ${onOpen.mock.calls.length} times, Ctrl+F default prevented ${ctrlF.defaultPrevented}`);
    expect(onOpen).toHaveBeenCalledTimes(3);
    expect(ctrlF.defaultPrevented).toBe(true);
    parrot.unmount();
    const plain = vi.fn();
    renderHook(() => useSearchPaletteShortcut(plain));
    const browserFind = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true });
    window.dispatchEvent(browserFind);
    log(`default: opened ${plain.mock.calls.length} times, Ctrl+F default prevented ${browserFind.defaultPrevented}`);
    expect(plain).not.toHaveBeenCalled();
    expect(browserFind.defaultPrevented).toBe(false);
  });
});

/**
 * @level component
 * @why Dodo's search answers in three groups (DODO-LIB-09): one mixed list hides an author among their books.
 */
describe("GroupedSearchPalette (DODO-LIB-09)", () => {
  afterEach(cleanup);

  const books = Array.from({ length: 70 }, (_, i) => `Moon ${i + 1}`);
  const groups = [
    { id: "books", title: "Books", index: createFuzzyIndex(books, (name) => [name]) },
    { id: "authors", title: "Authors", index: createFuzzyIndex(["Ann Moon", "Jules Verne"], (name) => [name]) },
  ];
  const headings = () => screen.queryAllByTestId("search-palette-group").map((row) => row.textContent);
  const more = () => screen.queryAllByTestId("search-palette-more").map((row) => row.textContent);
  const show = (onSelect = vi.fn()) => {
    const onOpenChange = vi.fn();
    render(
      <GroupedSearchPalette open onOpenChange={onOpenChange} groups={groups} describe={(name) => ({ key: name, title: name })} labels={labels} more="{{count}} more" onSelect={onSelect} />,
    );
    return { onSelect, onOpenChange, input: screen.getByTestId("search-palette-input") };
  };

  // @req UX-SEARCH-01[dodo]
  it("shows a few of each kind under its name, and the arrows go from one group to the next", () => {
    const { onSelect, input } = show();
    fireEvent.change(input, { target: { value: "moon" } });
    log(`groups ${JSON.stringify(headings())}, ${rows().length} rows, ${JSON.stringify(more())}`);
    expect(headings()).toEqual(["Books", "Authors"]);
    expect(rows()).toHaveLength(6);
    expect(more()).toEqual(["65 more"]);
    // Past the five books and their "65 more" row.
    for (let i = 0; i < 6; i++) fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("Ann Moon");
    fireEvent.change(input, { target: { value: "jules vrene" } });
    expect(headings()).toEqual(["Authors"]);
  });

  // @req DODO-OFFL-03
  it("a row that cannot open is greyed out, and neither a click nor Enter chooses it", () => {
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <GroupedSearchPalette open onOpenChange={onOpenChange} groups={groups} describe={(name) => ({ key: name, title: name, unavailable: name !== "Ann Moon" })} labels={labels} more="{{count}} more" onSelect={onSelect} />,
    );
    const input = screen.getByTestId("search-palette-input");
    fireEvent.change(input, { target: { value: "moon" } });
    const [first] = screen.getAllByTestId("search-palette-result");
    expect(first!.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(first!);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    const author = screen.getByRole("option", { name: "Ann Moon" });
    expect(author.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(author);
    expect(onSelect).toHaveBeenCalledWith("Ann Moon");
  });

  // @req UX-SEARCH-01[dodo]
  it("the last row of a group brings its other matches and keeps the palette open; the next key starts over", () => {
    const { onSelect, onOpenChange, input } = show();
    fireEvent.change(input, { target: { value: "moon" } });
    for (let i = 0; i < 5; i++) fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(more()).toEqual(["15 more"]);
    fireEvent.click(screen.getByTestId("search-palette-more"));
    expect(more()).toEqual([]);
    expect(rows()).toHaveLength(71);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "moon " } });
    expect(more()).toEqual(["65 more"]);
  });
});
