import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Search } from "lucide-react";
import { createFuzzyIndex, searchFuzzyGroups, type FuzzyIndex } from "@space/shared/fuzzySearch";

import { RenderBoundary } from "./render-boundary";
import { UNAVAILABLE_CLASS } from "./unavailable";
import { cn } from "./utils";

/**
 * The search palette of Badger, Parrot and Dodo (UX-SEARCH-01): a modal opened from the header's search button or
 * Ctrl+K / Cmd+K, ranking the library live as the user types with the shared typo-tolerant matcher
 * (UX-SEARCH-02). Up/Down move the highlight, Enter opens the highlighted result, Esc closes. The results are one
 * list (`SearchPalette`), or a few of each kind under its name (`GroupedSearchPalette`).
 */

export type SearchPaletteItem = {
  /** Unique across all kinds. */
  key: string;
  /** Kind shown as a tag on the row (title, person, artist, album, song); a key of `labels.kinds`. None: no tag. */
  kind?: string;
  title: string;
  subtitle?: string;
  /**
   * The subtitle as names that each open their own page (Parrot's artist and album, PAR-NAV-05), joined by " · ";
   * shown instead of `subtitle` unless the row names the keyword it matched.
   */
  subtitleLinks?: readonly { text: string; onOpen?: () => void }[];
  /** App-specific artwork reference (a poster path, a cover id) handed to `renderImage`. */
  image?: string | null;
  /** Other searched texts (people in a title, the artist of an album); a match there names it on the row. */
  keywords?: readonly string[];
  /** Icon buttons on the row (Parrot's Add to queue on a song, PAR-CARD-02); they act without opening the result. */
  actions?: readonly SearchPaletteItemAction[];
  /** Greyed out and opens nothing: offline, what is not on the computer, as in the library (DODO-OFFL-03). */
  unavailable?: boolean;
};

export type SearchPaletteItemAction = {
  label: string;
  icon: React.ReactNode;
  onSelect: () => void;
  testId: string;
};

export type SearchPaletteLabels = {
  /** Dialog name for screen readers. */
  title: string;
  placeholder: string;
  /** Shown when the query matches nothing. */
  empty: string;
  /** Shown before anything is typed. */
  hint: string;
  /** Prefix of the matched keyword on a row, e.g. "With" in "With Keanu Reeves". */
  matchedVia: string;
  kinds: Record<string, string>;
};

type PaletteProps<T> = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labels: SearchPaletteLabels;
  onSelect: (item: T) => void;
  /** Draws a row's 40px artwork (each app resolves its own image paths); rows without one show the title's initial. */
  renderImage?: (item: T) => React.ReactNode;
};

export type SearchPaletteProps = PaletteProps<SearchPaletteItem> & {
  items: readonly SearchPaletteItem[];
  /** Most rows shown at once. */
  limit?: number;
};

const NO_ITEMS: readonly SearchPaletteItem[] = [];
const itself = (item: SearchPaletteItem) => item;

export function SearchPalette({ items, limit = 30, ...props }: SearchPaletteProps) {
  // Indexed when the palette opens, not at each key.
  const searched = props.open ? items : NO_ITEMS;
  const groups = React.useMemo(() => [{ id: "all", index: createFuzzyIndex(searched, (item) => [item.title, ...(item.keywords ?? [])]) }], [searched]);
  return <Palette {...props} groups={groups} describe={itself} limit={limit} />;
}

export type SearchPaletteGroup<T> = { id: string; title: string; index: FuzzyIndex<T> };

export type GroupedSearchPaletteProps<T> = PaletteProps<T> & {
  /** In the order shown; keep it the same array while the library does not change. */
  groups: readonly SearchPaletteGroup<T>[];
  /** The row of a hit; asked only for the rows shown. Its keys are unique across the groups. */
  describe: (item: T) => SearchPaletteItem;
  /** The row that shows the next matches of a group; `{{count}}` is how many are left. */
  more: string;
};

/** Matches of a group shown at first, and shown more at each press of its last row. */
export const SEARCH_PALETTE_GROUP_ROWS = 5;
export const SEARCH_PALETTE_MORE_ROWS = 50;

export function GroupedSearchPalette<T>(props: GroupedSearchPaletteProps<T>) {
  return <Palette {...props} limit={SEARCH_PALETTE_GROUP_ROWS} />;
}

type Entry<T> = { hit: T; field: number; group: number } | { left: number; group: number };

function Palette<T>({
  open,
  onOpenChange,
  groups,
  describe,
  labels,
  more,
  onSelect,
  renderImage,
  limit,
}: PaletteProps<T> & { groups: readonly { id: string; title?: string; index: FuzzyIndex<T> }[]; describe: (item: T) => SearchPaletteItem; more?: string; limit: number }) {
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  /** Rows added to a group since the last key. */
  const [added, setAdded] = React.useState<Record<string, number>>({});
  const listRef = React.useRef<HTMLUListElement>(null);

  React.useEffect(() => {
    if (!open) search("");
  }, [open]);

  const entries = React.useMemo(() => {
    const list: Entry<T>[] = [];
    for (const { id, hits, total } of searchFuzzyGroups(groups, query, (group) => limit + (added[group] ?? 0))) {
      const group = groups.findIndex((candidate) => candidate.id === id);
      for (const { item, field } of hits) list.push({ hit: item, field, group });
      if (more && hits.length < total) list.push({ left: total - hits.length, group });
    }
    return list;
  }, [groups, query, limit, added, more]);

  React.useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const search = (value: string) => {
    setQuery(value);
    setActive(0);
    setAdded({});
  };

  const choose = (entry: Entry<T>) => {
    if ("left" in entry) {
      const { id } = groups[entry.group]!;
      setAdded((now) => ({ ...now, [id]: (now[id] ?? 0) + SEARCH_PALETTE_MORE_ROWS }));
      return;
    }
    if (describe(entry.hit).unavailable) return;
    onOpenChange(false);
    onSelect(entry.hit);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (entries.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + entries.length) % entries.length);
    } else if (event.key === "Enter") {
      const entry = entries[active];
      if (!entry) return;
      event.preventDefault();
      choose(entry);
    }
  };

  const listId = React.useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const trimmed = query.trim();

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
            <input
              data-testid="search-palette-input"
              autoFocus
              role="combobox"
              aria-expanded={entries.length > 0}
              aria-controls={listId}
              aria-activedescendant={entries[active] ? optionId(active) : undefined}
              aria-autocomplete="list"
              value={query}
              placeholder={labels.placeholder}
              onChange={(event) => search(event.target.value)}
              onKeyDown={onKeyDown}
              className="min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-muted-foreground"
            />
          </div>
          {trimmed === "" || entries.length === 0 ? (
            <p data-testid="search-palette-status" className="px-5 py-6 text-sm text-muted-foreground">
              {trimmed === "" ? labels.hint : labels.empty}
            </p>
          ) : (
            <ul ref={listRef} id={listId} role="listbox" aria-label={labels.title} className="overflow-y-auto p-2">
              {entries.map((entry, index) => {
                const { id, title } = groups[entry.group]!;
                const heading = title && entries[index - 1]?.group !== entry.group ? <SearchPaletteHeading>{title}</SearchPaletteHeading> : null;
                if ("left" in entry) {
                  return (
                    <li
                      key={`more:${id}`}
                      id={optionId(index)}
                      data-index={index}
                      data-testid="search-palette-more"
                      role="option"
                      aria-selected={index === active}
                      onMouseMove={() => setActive(index)}
                      onClick={() => choose(entry)}
                      className={cn("cursor-pointer rounded-xl px-3 py-2 text-sm font-medium", index === active ? "bg-accent text-accent-foreground" : "text-primary")}
                    >
                      {more!.replace("{{count}}", String(entry.left))}
                    </li>
                  );
                }
                const item = describe(entry.hit);
                const via = entry.field > 0 ? item.keywords?.[entry.field - 1] : undefined;
                const lit = index === active && !item.unavailable;
                const subtitle = via ? `${labels.matchedVia} ${via}` : item.subtitle;
                return (
                  <React.Fragment key={item.key}>
                  {heading}
                  <li
                    id={optionId(index)}
                    data-index={index}
                    data-testid="search-palette-result"
                    role="option"
                    aria-selected={index === active}
                    aria-disabled={item.unavailable || undefined}
                    onMouseMove={() => setActive(index)}
                    onClick={() => choose(entry)}
                    className={cn(
                      "flex items-center gap-3 rounded-xl px-3 py-2",
                      item.unavailable ? cn("cursor-default", UNAVAILABLE_CLASS) : "cursor-pointer",
                      lit ? "bg-accent text-accent-foreground" : "text-foreground",
                      index === active && !lit && "bg-muted",
                    )}
                  >
                    {/* UX-CRASH-01: a result that throws shows a placeholder in its place; the other results stay. */}
                    <RenderBoundary name={`search-result:${item.key}`} variant="item" className="min-h-10 flex-1">
                    {item.image && renderImage ? (
                      <span className="h-10 w-10 shrink-0 overflow-hidden rounded-md">{renderImage(entry.hit)}</span>
                    ) : (
                      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-sm text-muted-foreground">
                        {item.title.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.title}</span>
                      {subtitle ? (
                        <span data-testid="search-palette-subtitle" className={cn("block truncate text-sm", lit ? "text-accent-foreground opacity-80" : "text-muted-foreground")}>
                          {!via && item.subtitleLinks
                            ? item.subtitleLinks.map((link, part) => (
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
                            : subtitle}
                        </span>
                      ) : null}
                    </span>
                    {item.actions?.map((action) => (
                      <button
                        key={action.testId}
                        type="button"
                        aria-label={action.label}
                        title={action.label}
                        data-testid={action.testId}
                        className="flex size-8 shrink-0 items-center justify-center rounded-md opacity-80 hover:bg-background/40 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={(event) => {
                          // Acts on the song and leaves the palette open, to add more.
                          event.stopPropagation();
                          action.onSelect();
                        }}
                      >
                        {action.icon}
                      </button>
                    ))}
                    {item.kind ? (
                      <span
                        data-testid="search-palette-kind"
                        className={cn(
                          "shrink-0 rounded-full border px-2 py-0.5 text-xs",
                          lit ? "border-current text-accent-foreground opacity-80" : "border-border text-muted-foreground",
                        )}
                      >
                        {labels.kinds[item.kind] ?? item.kind}
                      </span>
                    ) : null}
                    </RenderBoundary>
                  </li>
                  </React.Fragment>
                );
              })}
            </ul>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
      </RenderBoundary>
    </DialogPrimitive.Root>
  );
}

/** The name of a group of results, over its rows. */
export const SearchPaletteHeading = ({ children }: { children: React.ReactNode }) => (
  <li role="presentation" data-testid="search-palette-group" className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:pt-1">
    {children}
  </li>
);

/**
 * Opens the palette on Ctrl+K (Cmd+K on macOS) anywhere in the window; with `find`, Ctrl+F / Cmd+F too, taken from
 * the browser's own find-in-page (UX-SEARCH-03, Parrot).
 */
export function useSearchPaletteShortcut(onOpen: () => void, enabled = true, options: { find?: boolean } = {}) {
  const find = options.find ?? false;
  React.useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!(key === "k" || (find && key === "f")) || event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpen, enabled, find]);
}
