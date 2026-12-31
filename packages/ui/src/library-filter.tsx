/**
 * What the library row's Filter and Sort panels hold (UX-LIB-01), shared by the apps whose library is filtered by lists
 * of choices: Badger's desktop app and web player, and Dodo's desktop app (REL-FAM-02).
 */
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { groupDigits } from "@space/shared/format";
import { LibraryModalSection, LibraryPills, type LibraryPill } from "./library-row";
import { Input } from "./input";

/** One choice of a Filter list: what is remembered when it is picked, and its words, already translated. */
export type LibraryFilterOption = { value: string; label: string };

/** Up to this many choices a Filter list is plain chips; past it (Actors, Directors in a big library) a search narrows them. */
export const FILTER_CHIP_LIMIT = 15;

/**
 * UX-LIB-01: one list of the Filter panel: chips that are on while picked. A short list
 * (watch state, a small library's genres) shows every chip; a long one shows a search, its picked chips, and the
 * first FILTER_CHIP_LIMIT matches, then a "+N more" chip that shows the rest in place. Nothing scrolls inside the
 * panel, which scrolls as one.
 */
export function LibraryFilterPicker({
  searchPlaceholder,
  emptyText,
  language,
  moreLabel,
  options,
  selected,
  onChange,
}: {
  searchPlaceholder: string;
  emptyText: string;
  /** The app's language: groups the digits of "+N more". */
  language: string;
  /** The "+N more" chip's words, given N. */
  moreLabel: (count: number) => string;
  options: LibraryFilterOption[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  // "+N more" vanishes as it is pressed: the focus moves on to the first chip it revealed (else it falls to the panel).
  const [focusChip, setFocusChip] = useState<number | null>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusChip === null) return;
    chipsRef.current?.querySelectorAll("button")[focusChip]?.focus();
    setFocusChip(null);
  }, [focusChip]);
  const searchable = options.length > FILTER_CHIP_LIMIT;
  const selectedSet = new Set(selected);
  const q = query.trim().toLowerCase();
  const picked = searchable ? options.filter((option) => selectedSet.has(option.value)) : [];
  const matches = searchable ? options.filter((option) => !selectedSet.has(option.value) && (!q || option.label.toLowerCase().includes(q))) : options;
  const visible = expanded ? matches : matches.slice(0, FILTER_CHIP_LIMIT);
  const hidden = matches.length - visible.length;
  const toggle = (value: string) => onChange(selectedSet.has(value) ? selected.filter((entry) => entry !== value) : [...selected, value]);
  const pills: LibraryPill[] = [...picked, ...visible].map((option) => ({ id: option.value, label: option.label, on: selectedSet.has(option.value), onClick: () => toggle(option.value) }));
  if (hidden > 0)
    pills.push({
      id: "__more",
      label: groupDigits(moreLabel(hidden), language),
      onClick: () => {
        setExpanded(true);
        setFocusChip(pills.length - 1);
      },
      testId: "library-filter-more",
    });
  return (
    <div className="space-y-2">
      {searchable ? <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} /> : null}
      {pills.length === 0 ? (
        <div className="text-xs text-muted-foreground">{emptyText}</div>
      ) : (
        <div ref={chipsRef}>
          <LibraryPills pills={pills} />
        </div>
      )}
    </div>
  );
}

/** The Sort panel: which field (added, name, release) and which direction; labels arrive translated, colours are the theme's. */
export function LibrarySortPanel<T extends string>({
  byLabel,
  directionLabel,
  options,
  value,
  onChange,
  direction,
  directionText,
  onToggleDirection,
}: {
  byLabel: string;
  directionLabel: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  direction: "asc" | "desc";
  /** "Ascending" or "Descending", already translated. */
  directionText: string;
  onToggleDirection: () => void;
}) {
  return (
    <>
      <LibraryModalSection label={byLabel}>
        <LibraryPills pills={options.map((option) => ({ id: option.value, label: option.label, on: value === option.value, onClick: () => onChange(option.value), testId: `library-sort-${option.value}` }))} />
      </LibraryModalSection>
      <LibraryModalSection label={directionLabel}>
        <LibraryPills
          pills={[{ id: "direction", label: directionText, onClick: onToggleDirection, testId: "library-sort-direction", icon: direction === "asc" ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden /> }]}
        />
      </LibraryModalSection>
    </>
  );
}
