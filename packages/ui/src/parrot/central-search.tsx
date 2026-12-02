import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Filter, ListEnd, Search, Tag, X } from "lucide-react";
import {
  PARROT_CENTRAL_SEARCH_KINDS,
  parrotCentralSearchGroupsSlices,
  parrotCentralSearchSize,
  parrotCentralSearchSlices,
  parseParrotCentralSearchInput,
  type ParrotCentralSearchFilter,
  type ParrotCentralSearchGroupKind,
  type ParrotCentralSearchGroups,
  type ParrotCentralSearchItem,
  type ParrotCentralSearchKind,
  type ParrotCentralSearchKindNames,
  type ParrotCentralSearchSource,
} from "@space/parrot-core";
import type { ParrotShellKey } from "@space/parrot-core/shell-strings";
import type { FuzzyGroupHits, FuzzyHit } from "@space/shared/fuzzySearch";
import { searchPaletteStrings } from "@space/shared/searchPaletteStrings";
import { allAtOnce, runInSlices, type SliceStats } from "@space/shared/slices";

import { RenderBoundary } from "../render-boundary";
import { cn } from "../utils";

/**
 * Parrot's one search on the computer (UX-SEARCH-03): the palette of UX-SEARCH-01, opened by the top bar's Search
 * button, Ctrl/Cmd+K and Ctrl/Cmd+F. Results come in groups by kind, the page's kind first, a few each with a
 * "Show all N" link; a genre, a tag, a decade or a song field's value is offered as a filter ("Genre: Lindy hop").
 * "/" lists the kinds and narrows them as the user types; Tab, a space or Enter sets the "In: Playlists" stamp, which
 * its ✕ or Backspace in the empty field removes. The library is indexed in the background and searched in slices
 * (PAR-PERF-01), with the shared matcher (UX-SEARCH-02).
 */

type SongItem = Extract<ParrotCentralSearchItem, { kind: "song" }>;

export type ParrotCentralSearchPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the palette finds; keep it the same object while the library does not change (it is indexed again). */
  source: ParrotCentralSearchSource;
  /** The kind of the page the user is on, listed first; null on pages of no kind (Home, Settings). */
  page: ParrotCentralSearchGroupKind | null;
  /** The app's UI language code. */
  language: string | undefined;
  t: (key: ParrotShellKey, vars?: Record<string, string | number>) => string;
  onOpenArtist: (id: string) => void;
  onOpenAlbum: (id: string) => void;
  onOpenPlaylist: (id: string) => void;
  /** Opens the genre's page (PAR-LIB-07). */
  onOpenGenre: (id: string) => void;
  /** Opens the Playlists page with only this tag picked (PAR-PL-06). */
  onOpenTag: (id: string) => void;
  /** Shows the songs with this filter on (a decade, a song field's value; PAR-LIB-06, PAR-FIELD-01). */
  onApplyFilter: (filter: ParrotCentralSearchFilter) => void;
  /** Draws an album's cover. */
  renderCover?: (albumId: string) => React.ReactNode;
  /** A song result's Add to queue button (PAR-CARD-02). */
  addToQueue?: { label: string; onAdd: (song: SongItem) => void };
};

/** Up to this many items are searched at once; a longer library is searched in slices. */
export const PARROT_CENTRAL_SEARCH_AT_ONCE_MAX = 2_000;
/** Rows of a group shown in full drawn at a time; scrolling or moving down draws the next ones. */
export const PARROT_CENTRAL_SEARCH_ROWS_STEP = 100;

type Found = { key: string; groups: FuzzyGroupHits<ParrotCentralSearchItem>[] };
type Entry =
  | { type: "hit"; group: ParrotCentralSearchGroupKind; hit: FuzzyHit<ParrotCentralSearchItem> }
  | { type: "more"; group: ParrotCentralSearchGroupKind; total: number };

const NOTHING: Found = { key: "", groups: [] };

const itemKey = (item: ParrotCentralSearchItem) => {
  if (item.kind !== "filter") return `${item.kind}:${item.id}`;
  const { filter } = item;
  return filter.kind === "decade" ? `decade:${filter.decade}` : filter.kind === "pick" ? `pick:${filter.fieldId}:${filter.option}` : `yes:${filter.fieldId}`;
};

const logStats = (stats?: SliceStats) => (stats ? { sliced: 1, work: Math.round(stats.workMs), longest: Math.round(stats.longestSliceMs * 10) / 10, slices: stats.slices } : {});

export function ParrotCentralSearchPalette({
  open,
  onOpenChange,
  source,
  page,
  language,
  t,
  onOpenArtist,
  onOpenAlbum,
  onOpenPlaylist,
  onOpenGenre,
  onOpenTag,
  onApplyFilter,
  renderCover,
  addToQueue,
}: ParrotCentralSearchPaletteProps) {
  const labels = React.useMemo(() => searchPaletteStrings("parrot", language), [language]);
  const names = React.useMemo(() => Object.fromEntries(PARROT_CENTRAL_SEARCH_KINDS.map((kind) => [kind, t(`search.slash.${kind}`)])) as ParrotCentralSearchKindNames, [t]);
  const [text, setText] = React.useState("");
  const [stamp, setStamp] = React.useState<ParrotCentralSearchKind | null>(null);
  const [opened, setOpened] = React.useState<ParrotCentralSearchGroupKind | null>(null);
  const [active, setActive] = React.useState(0);
  const [shown, setShown] = React.useState(PARROT_CENTRAL_SEARCH_ROWS_STEP);
  const [groups, setGroups] = React.useState<ParrotCentralSearchGroups | null>(null);
  const [sliced, setSliced] = React.useState<Found>(NOTHING);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);

  // The library is indexed in the background whenever it changes, so the first key typed is answered at once.
  React.useEffect(() => {
    const started = performance.now();
    return runInSlices(parrotCentralSearchGroupsSlices(source), (built, stats) => {
      console.info("central-search.index", JSON.stringify({ items: parrotCentralSearchSize(built), ms: Math.round(performance.now() - started), ...logStats(stats) }));
      setGroups(built);
    });
  }, [source]);

  React.useEffect(() => {
    if (open) return;
    setText("");
    setStamp(null);
    setOpened(null);
    setSliced(NOTHING);
  }, [open]);

  const input = stamp ? null : parseParrotCentralSearchInput(text, names);
  const kinds = input?.kind === "slash" ? input.kinds : null;
  const query = stamp ? text : input?.kind === "plain" ? input.query : "";
  // Typing never waits for the search: React answers the field first and the results follow.
  const deferredQuery = React.useDeferredValue(query.trim());
  const scope = React.useMemo(() => ({ page, stamp, opened }), [page, stamp, opened]);
  const resultKey = `${deferredQuery}\u0000${stamp ?? ""}\u0000${opened ?? ""}`;
  const size = React.useMemo(() => (groups ? parrotCentralSearchSize(groups) : 0), [groups]);
  const sliceSearch = size > PARROT_CENTRAL_SEARCH_AT_ONCE_MAX;
  const searching = open && groups !== null && deferredQuery !== "";

  const atOnce = React.useMemo(() => {
    if (!searching || sliceSearch) return NOTHING;
    const started = performance.now();
    const found = allAtOnce(parrotCentralSearchSlices(groups!, deferredQuery, scope));
    console.info("central-search.results", JSON.stringify({ length: deferredQuery.length, ms: Math.round(performance.now() - started), groups: found.map(({ id, total }) => ({ id, total })) }));
    return { key: resultKey, groups: found };
  }, [searching, sliceSearch, groups, deferredQuery, scope, resultKey]);
  React.useEffect(() => {
    if (!searching || !sliceSearch) return undefined;
    const started = performance.now();
    return runInSlices(parrotCentralSearchSlices(groups!, deferredQuery, scope), (found, stats) => {
      console.info("central-search.results", JSON.stringify({ length: deferredQuery.length, ms: Math.round(performance.now() - started), ...logStats(stats), groups: found.map(({ id, total }) => ({ id, total })) }));
      setSliced({ key: resultKey, groups: found });
    });
  }, [searching, sliceSearch, groups, deferredQuery, scope, resultKey]);
  // While a long library is searched the last results stay, so the list does not blink at each key.
  const found = !searching ? NOTHING : sliceSearch ? sliced : atOnce;

  React.useEffect(() => {
    setActive(0);
    setShown(PARROT_CENTRAL_SEARCH_ROWS_STEP);
  }, [found.key, kinds?.length]);

  const entries = React.useMemo<Entry[]>(() => {
    const list: Entry[] = [];
    for (const group of found.groups) {
      const id = group.id as ParrotCentralSearchGroupKind;
      for (const hit of group.hits.slice(0, shown)) list.push({ type: "hit", group: id, hit });
      if (group.hits.length < group.total) list.push({ type: "more", group: id, total: group.total });
    }
    return list;
  }, [found, shown]);
  const drawnAll = found.groups.every((group) => group.hits.length <= shown);

  React.useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // A group shown in full draws its next rows as the user scrolls to its end.
  const sentinelRef = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || drawnAll || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) setShown((count) => count + PARROT_CENTRAL_SEARCH_ROWS_STEP);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [drawnAll, entries]);

  const setStampTo = (kind: ParrotCentralSearchKind) => {
    console.info("central-search.stamp", JSON.stringify({ kind }));
    setStamp(kind);
    setOpened(null);
    setText("");
    inputRef.current?.focus();
  };
  const removeStamp = () => {
    console.info("central-search.stamp", JSON.stringify({ kind: null }));
    setStamp(null);
    inputRef.current?.focus();
  };
  const showAll = (group: ParrotCentralSearchGroupKind) => {
    console.info("central-search.show-all", JSON.stringify({ group }));
    // A kind the slash can name opens as its stamp, so the ✕ comes back to every kind; filters open in place.
    if (group === "filters") setOpened(group);
    else {
      setStamp(group);
      setText(query);
    }
    inputRef.current?.focus();
  };

  const choose = (item: ParrotCentralSearchItem, group: string, rank: number) => {
    console.info("central-search.select", JSON.stringify({ group, rank, length: query.length, stamped: stamp !== null }));
    onOpenChange(false);
    switch (item.kind) {
      case "artist":
        return onOpenArtist(item.id);
      case "album":
        return onOpenAlbum(item.id);
      case "song":
        // Parrot has no page for one song: its album opens.
        return onOpenAlbum(item.albumId);
      case "playlist":
        return onOpenPlaylist(item.id);
      case "genre":
        return onOpenGenre(item.id);
      case "tag":
        return onOpenTag(item.id);
      case "filter":
        return onApplyFilter(item.filter);
    }
  };

  const pick = (index: number) => {
    const entry = entries[index];
    if (!entry) return;
    if (entry.type === "more") showAll(entry.group);
    else choose(entry.hit.item, entry.group, index);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (kinds) {
      const kind = kinds[Math.min(active, kinds.length - 1)];
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((at) => (at + (event.key === "ArrowDown" ? 1 : -1) + kinds.length) % kinds.length);
      } else if ((event.key === "Tab" || event.key === " " || event.key === "Enter") && kind && !event.shiftKey) {
        event.preventDefault();
        setStampTo(kind);
      }
      return;
    }
    if (event.key === "Backspace" && stamp && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
      event.preventDefault();
      removeStamp();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (entries.length === 0) return;
      const next = (active + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length;
      if (next >= entries.length - 1 && !drawnAll) setShown((count) => count + PARROT_CENTRAL_SEARCH_ROWS_STEP);
      setActive(next);
    } else if (event.key === "Enter") {
      if (!entries[active]) return;
      event.preventDefault();
      pick(active);
    }
  };

  const onChange = (value: string) => {
    if (!stamp) {
      const parsed = parseParrotCentralSearchInput(value, names);
      // "/playlists gym" typed or pasted at once sets the stamp too.
      if (parsed.kind === "stamp") {
        setStampTo(parsed.stamp);
        setText(parsed.query);
        return;
      }
    }
    setText(value);
  };

  const listId = React.useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const groupName = (group: ParrotCentralSearchGroupKind) => t(`search.group.${group}`);
  const filterRow = (field: string, value: string) => t("search.filter.row", { field, value });

  const rowText = (item: ParrotCentralSearchItem): { title: string; subtitle?: string; links?: { text: string; onOpen?: () => void }[]; image?: string; icon?: React.ReactNode } => {
    const artistLink = (name: string, id: string | null | undefined) => (name ? [{ text: name, onOpen: id ? () => onOpenArtist(id) : undefined }] : []);
    switch (item.kind) {
      case "artist":
      case "playlist":
        return { title: item.name };
      case "album":
        return { title: item.title, subtitle: item.artistName, links: item.artistId && item.artistName ? artistLink(item.artistName, item.artistId) : undefined, image: item.id };
      case "song":
        return { title: item.title, subtitle: `${item.artistName} · ${item.albumTitle}`, links: [...artistLink(item.artistName, item.artistId), { text: item.albumTitle, onOpen: () => onOpenAlbum(item.albumId) }], image: item.albumId };
      case "genre":
        return { title: filterRow(t("library.filterGenre"), item.name), subtitle: item.detail, icon: <Filter aria-hidden className="h-4 w-4" /> };
      case "tag":
        return { title: filterRow(t("search.filter.tag"), item.name), subtitle: item.detail, icon: <Tag aria-hidden className="h-4 w-4" /> };
      case "filter":
        return { title: filterRow(item.field, item.value), icon: <Filter aria-hidden className="h-4 w-4" /> };
    }
  };

  const status = kinds ? null : query.trim() === "" ? labels.hint : groups === null ? t("search.loading") : found.key !== "" && entries.length === 0 ? labels.empty : null;

  let lastGroup: string | null = null;
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {/* UX-CRASH-01: a crash inside the palette closes it; the window guard says why. */}
      <RenderBoundary name="search-palette" resetKey={open} onDismiss={() => onOpenChange(false)}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
          <DialogPrimitive.Content
            data-testid="search-palette"
            aria-describedby={undefined}
            className="fixed left-1/2 top-[12vh] z-50 flex max-h-[70vh] w-[calc(100vw-2rem)] max-w-2xl -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-2xl"
          >
            <DialogPrimitive.Title className="sr-only">{labels.title}</DialogPrimitive.Title>
            <div className="flex items-center gap-3 border-b border-border px-5 py-4">
              <Search aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
              {stamp ? (
                <span data-testid="search-palette-stamp" className="flex shrink-0 items-center gap-1 rounded-full bg-accent py-0.5 pl-3 pr-1 text-sm font-medium text-accent-foreground">
                  {t("search.in", { kind: groupName(stamp) })}
                  <button
                    type="button"
                    aria-label={t("search.removeStamp")}
                    title={t("search.removeStamp")}
                    data-testid="search-palette-stamp-remove"
                    onClick={removeStamp}
                    className="flex size-5 items-center justify-center rounded-full opacity-80 hover:bg-background/40 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X aria-hidden className="h-3.5 w-3.5" />
                  </button>
                </span>
              ) : null}
              <input
                ref={inputRef}
                data-testid="search-palette-input"
                autoFocus
                role="combobox"
                aria-expanded={entries.length > 0 || kinds !== null}
                aria-controls={listId}
                aria-activedescendant={kinds ? (kinds[active] ? optionId(active) : undefined) : entries[active] ? optionId(active) : undefined}
                aria-autocomplete="list"
                value={text}
                placeholder={labels.placeholder}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={onKeyDown}
                className="min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-muted-foreground"
              />
            </div>
            {kinds ? (
              <ul ref={listRef} id={listId} role="listbox" aria-label={t("search.kindsTitle")} data-testid="search-palette-kinds" className="overflow-y-auto p-2">
                <li role="presentation" className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("search.kindsTitle")}
                </li>
                {kinds.map((kind, index) => (
                  <li
                    key={kind}
                    id={optionId(index)}
                    data-index={index}
                    data-testid="search-palette-kind-option"
                    role="option"
                    aria-selected={index === active}
                    onMouseMove={() => setActive(index)}
                    onClick={() => setStampTo(kind)}
                    className={cn("flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2", index === active ? "bg-accent text-accent-foreground" : "text-foreground")}
                  >
                    <span className="font-mono text-sm opacity-80">/{names[kind]}</span>
                    <span className="font-medium">{groupName(kind)}</span>
                  </li>
                ))}
              </ul>
            ) : status !== null ? (
              <p data-testid="search-palette-status" className="px-5 py-6 text-sm text-muted-foreground">
                {status}
              </p>
            ) : (
              <ul ref={listRef} id={listId} role="listbox" aria-label={labels.title} className="overflow-y-auto p-2">
                {entries.map((entry, index) => {
                  const heading =
                    entry.group !== lastGroup ? (
                      <li key={`group:${entry.group}`} role="presentation" data-testid="search-palette-group" className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:pt-1">
                        {groupName(entry.group)}
                      </li>
                    ) : null;
                  lastGroup = entry.group;
                  if (entry.type === "more") {
                    return (
                      <React.Fragment key={`more:${entry.group}`}>
                        {heading}
                        <li
                          id={optionId(index)}
                          data-index={index}
                          data-testid="search-palette-show-all"
                          role="option"
                          aria-selected={index === active}
                          onMouseMove={() => setActive(index)}
                          onClick={() => showAll(entry.group)}
                          className={cn("cursor-pointer rounded-xl px-3 py-2 text-sm font-medium", index === active ? "bg-accent text-accent-foreground" : "text-primary")}
                        >
                          {t(`search.showAll.${entry.group}`, { n: entry.total.toLocaleString(language) })}
                        </li>
                      </React.Fragment>
                    );
                  }
                  const { item } = entry.hit;
                  const row = rowText(item);
                  const isActive = index === active;
                  return (
                    <React.Fragment key={itemKey(item)}>
                      {heading}
                      <li
                        id={optionId(index)}
                        data-index={index}
                        data-testid="search-palette-result"
                        data-kind={item.kind}
                        role="option"
                        aria-selected={isActive}
                        onMouseMove={() => setActive(index)}
                        onClick={() => choose(item, entry.group, index)}
                        className={cn("flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2", isActive ? "bg-accent text-accent-foreground" : "text-foreground")}
                      >
                        {/* UX-CRASH-01: a result that throws shows a placeholder in its place; the other results stay. */}
                        <RenderBoundary name={`search-result:${itemKey(item)}`} variant="item" className="min-h-10 flex-1">
                          {row.image && renderCover ? (
                            <span className="h-10 w-10 shrink-0 overflow-hidden rounded-md">{renderCover(row.image)}</span>
                          ) : (
                            <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-sm text-muted-foreground">
                              {row.icon ?? row.title.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{row.title}</span>
                            {row.subtitle ? (
                              <span data-testid="search-palette-subtitle" className={cn("block truncate text-sm", isActive ? "text-accent-foreground opacity-80" : "text-muted-foreground")}>
                                {row.links
                                  ? row.links.map((link, part) => (
                                      <React.Fragment key={part}>
                                        {part > 0 && " · "}
                                        {link.onOpen ? (
                                          <button
                                            type="button"
                                            className="hover:underline focus-visible:underline focus-visible:outline-none"
                                            data-testid="search-palette-subtitle-link"
                                            onClick={(event) => {
                                              // The name opens its own page, not the result's.
                                              event.stopPropagation();
                                              onOpenChange(false);
                                              link.onOpen!();
                                            }}
                                          >
                                            {link.text}
                                          </button>
                                        ) : (
                                          link.text
                                        )}
                                      </React.Fragment>
                                    ))
                                  : row.subtitle}
                              </span>
                            ) : null}
                          </span>
                          {item.kind === "song" && addToQueue ? (
                            <button
                              type="button"
                              aria-label={addToQueue.label}
                              title={addToQueue.label}
                              data-testid="search-palette-add-to-queue"
                              className="flex size-8 shrink-0 items-center justify-center rounded-md opacity-80 hover:bg-background/40 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={(event) => {
                                // Acts on the song and leaves the palette open, to add more.
                                event.stopPropagation();
                                addToQueue.onAdd(item);
                              }}
                            >
                              <ListEnd aria-hidden className="h-4 w-4" />
                            </button>
                          ) : null}
                        </RenderBoundary>
                      </li>
                    </React.Fragment>
                  );
                })}
                {drawnAll ? null : <li ref={sentinelRef} role="presentation" aria-hidden className="h-px" />}
              </ul>
            )}
            <p data-testid="search-palette-tip" className="border-t border-border px-5 py-2 text-xs text-muted-foreground">
              {t("search.tip")}
            </p>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </RenderBoundary>
    </DialogPrimitive.Root>
  );
}
