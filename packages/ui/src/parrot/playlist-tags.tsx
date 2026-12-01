// Parrot's playlist tags on the computer and in the browser (PAR-PL-06), shared by the desktop app and the web player:
// the All playlists / By tag switch, the one line of tag chips ending with "All tags (N)", the A–Z list behind it, the
// By tag tiles with ▶, and a playlist page's tag chips with "＋ Tag" and its picker. `useParrotPlaylistTags` keeps
// which view and which tags are picked, so the search palette can open a tag's playlists from anywhere in the app.
// The phone draws its own (apps/parrot/mobile); both read the tags through @space/parrot-core.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Pencil, Pin, PinOff, Play, Plus, Tag, Trash2, X } from "lucide-react";
import {
  cleanTagName,
  filterPlaylistsByTags,
  findTagByName,
  newTagEdit,
  playlistTags,
  tagLineOrder,
  tagsAtoZ,
  tagSongIds,
  type ParrotPlaylist,
  type ParrotPlaylistEdit,
  type ParrotTag,
} from "@space/parrot-core";
import { Button } from "../button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../dialog";
import { Input } from "../input";
import { cn } from "../utils";
import type { ParrotMenuItem } from "./menu";
import { ParrotConfirmDialog, type ParrotPlaylistText } from "./playlists";

export type ParrotPlaylistsMode = "all" | "byTag";

const chipClass = (picked: boolean) =>
  cn(
    "inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-sm font-medium transition",
    picked ? "border-primary bg-primary text-primary-foreground" : "border-border bg-secondary/40 text-foreground hover:border-primary/60"
  );

/** The All playlists / By tag switch at the top of the Playlists page. */
export function ParrotPlaylistsModeSwitch({ mode, onMode, t }: { mode: ParrotPlaylistsMode; onMode: (mode: ParrotPlaylistsMode) => void; t: ParrotPlaylistText }) {
  const option = (value: ParrotPlaylistsMode, label: string, testId: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === value}
      className={cn("h-8 rounded-full px-4 text-sm font-semibold transition", mode === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
      onClick={() => onMode(value)}
      data-testid={testId}
    >
      {label}
    </button>
  );
  return (
    <div role="radiogroup" className="inline-flex shrink-0 rounded-full bg-secondary/60 p-1" data-testid="playlists-mode" data-mode={mode}>
      {option("all", t("playlists.all"), "playlists-mode-all")}
      {option("byTag", t("playlists.byTag"), "playlists-mode-by-tag")}
    </div>
  );
}

/**
 * One line of tag chips that never wraps: pinned tags, then the most recently used, as many as fit the width, and
 * "All tags (N)" always at its end. Chip widths are measured on a hidden copy of the whole line.
 */
export function ParrotTagChipLine({
  tags,
  picked,
  onToggle,
  onAllTags,
  t,
}: {
  tags: readonly ParrotTag[];
  picked: readonly string[];
  onToggle: (tagId: string) => void;
  onAllTags: () => void;
  t: ParrotPlaylistText;
}) {
  const ordered = useMemo(() => tagLineOrder(tags), [tags]);
  const lineRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(ordered.length);
  const allLabel = t("playlists.allTags", { count: String(tags.length) });

  useLayoutEffect(() => {
    const line = lineRef.current;
    const measure = measureRef.current;
    if (!line || !measure) return;
    const count = () => {
      const width = line.clientWidth;
      const chips = [...measure.children] as HTMLElement[];
      const all = chips.pop();
      // jsdom and a line not laid out yet have no width: show every chip rather than none.
      if (!width || !all) return setFit(ordered.length);
      const gap = 8;
      let used = all.offsetWidth;
      let shown = 0;
      for (const chip of chips) {
        if (used + gap + chip.offsetWidth > width) break;
        used += gap + chip.offsetWidth;
        shown += 1;
      }
      setFit(shown);
    };
    count();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(count);
    observer.observe(line);
    return () => observer.disconnect();
  }, [ordered, allLabel]);

  const chip = (tag: ParrotTag, testId: string) => {
    const on = picked.includes(tag.id);
    return (
      <button key={tag.id} type="button" className={chipClass(on)} aria-pressed={on} onClick={() => onToggle(tag.id)} data-testid={testId} data-tag-id={tag.id} data-picked={on}>
        {on && <Check className="size-3.5" aria-hidden />}
        {tag.name}
      </button>
    );
  };
  const allChip = (testId: string) => (
    <button type="button" className={chipClass(false)} onClick={onAllTags} data-testid={testId}>
      {allLabel}
    </button>
  );
  return (
    <div ref={lineRef} className="relative flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-hidden" role="group" aria-label={t("playlists.tags")} data-testid="tag-chip-line">
      {ordered.slice(0, fit).map((tag) => chip(tag, "tag-chip"))}
      {allChip("tag-chip-all")}
      <div ref={measureRef} className="pointer-events-none invisible absolute left-0 top-0 flex flex-nowrap gap-2" aria-hidden>
        {ordered.map((tag) => chip(tag, "tag-chip-measure"))}
        {allChip("tag-chip-all-measure")}
      </div>
    </div>
  );
}

/**
 * "All tags (N)": every tag A–Z with a letter index; a row picks the tag, its pin puts it first on the line. A tag
 * stays here with 0 playlists until deleted (PAR-PL-06): the box on top makes a tag with no playlist, a row's pencil
 * renames it (onto another tag's name: a confirm, then the two merge), its bin deletes it from every playlist after a
 * confirm.
 */
export function ParrotAllTagsDialog({
  open,
  onOpenChange,
  tags,
  picked,
  onToggle,
  onPin,
  onCreate,
  onRename,
  onDelete,
  playlistCount,
  t,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tags: readonly ParrotTag[];
  picked: readonly string[];
  onToggle: (tagId: string) => void;
  onPin: (tagId: string, pinned: boolean) => void;
  onCreate: (name: string) => void;
  /** Renames the tag; onto another tag's name, the two become that tag. */
  onRename: (tagId: string, name: string) => void;
  onDelete: (tagId: string) => void;
  playlistCount: (n: number) => string;
  t: ParrotPlaylistText;
}) {
  const groups = useMemo(() => tagsAtoZ(tags), [tags]);
  const listRef = useRef<HTMLDivElement>(null);
  const jump = (letter: string) => listRef.current?.querySelector(`[data-letter="${CSS.escape(letter)}"]`)?.scrollIntoView?.({ block: "start" });
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [merging, setMerging] = useState<{ from: ParrotTag; into: ParrotTag; name: string } | null>(null);
  const [deleting, setDeleting] = useState<ParrotTag | null>(null);
  useEffect(() => {
    if (!open) {
      setNewName("");
      setRenaming(null);
    }
  }, [open]);
  const cleanNew = cleanTagName(newName);
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!cleanNew || findTagByName(tags, cleanNew)) return;
    console.info("[parrot-tags] tag created", JSON.stringify({ name: cleanNew }));
    onCreate(cleanNew);
    setNewName("");
  };
  const rename = (tag: ParrotTag, typed: string) => {
    const clean = cleanTagName(typed);
    setRenaming(null);
    if (!clean || clean === tag.name) return;
    const other = findTagByName(tags, clean);
    console.info("[parrot-tags] tag rename", JSON.stringify({ tagId: tag.id, from: tag.name, to: clean, into: other && other.id !== tag.id ? other.id : null }));
    if (other && other.id !== tag.id) setMerging({ from: tag, into: other, name: clean });
    else onRename(tag.id, clean);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-lg flex-col" closeLabel={t("playlists.cancel")} data-testid="all-tags-dialog">
        <DialogHeader>
          <DialogTitle className="pr-6">{t("playlists.allTagsTitle")}</DialogTitle>
          <DialogDescription>{t("playlists.allTagsBody")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={create} className="flex gap-2">
          <Input value={newName} onChange={(event) => setNewName(event.target.value)} aria-label={t("playlists.tagName")} placeholder={t("playlists.newTag")} maxLength={60} data-testid="all-tags-new-input" />
          <Button type="submit" disabled={!cleanNew || findTagByName(tags, cleanNew) !== undefined} data-testid="all-tags-new-make">
            {t("playlists.makeTag")}
          </Button>
        </form>
        {/* Never taller than the window (PAR-LIB-08): the list scrolls, the title stays in view. */}
        <div className="flex min-h-0 flex-1 gap-2">
          <div ref={listRef} className="-mx-2 max-h-[60vh] min-h-0 min-w-0 flex-1 overflow-y-auto" data-testid="all-tags-list">
            {groups.map((group) => (
              <section key={group.letter} data-letter={group.letter}>
                <h3 className="sticky top-0 bg-background px-2 py-1 text-xs font-bold text-muted-foreground">{group.letter}</h3>
                <ul>
                  {group.tags.map((tag) => {
                    const on = picked.includes(tag.id);
                    const pinLabel = t(tag.pinned ? "playlists.unpin" : "playlists.pin", { name: tag.name });
                    if (renaming?.id === tag.id)
                      return (
                        <li key={tag.id}>
                          <form
                            className="flex items-center gap-2 px-2 py-1"
                            onSubmit={(event) => {
                              event.preventDefault();
                              rename(tag, renaming.name);
                            }}
                          >
                            <Input
                              autoFocus
                              value={renaming.name}
                              onChange={(event) => setRenaming({ id: tag.id, name: event.target.value })}
                              onKeyDown={(event) => {
                                // Escape leaves the box, not the list.
                                if (event.key !== "Escape") return;
                                event.preventDefault();
                                event.stopPropagation();
                                setRenaming(null);
                              }}
                              aria-label={t("playlists.renameTag", { name: tag.name })}
                              maxLength={60}
                              className="h-8"
                              data-testid="all-tags-rename-input"
                            />
                            <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(null)} data-testid="all-tags-rename-cancel">
                              {t("playlists.cancel")}
                            </Button>
                            <Button type="submit" size="sm" disabled={!cleanTagName(renaming.name)} data-testid="all-tags-rename-save">
                              {t("playlists.save")}
                            </Button>
                          </form>
                        </li>
                      );
                    const renameLabel = t("playlists.renameTag", { name: tag.name });
                    const deleteLabel = t("playlists.deleteTag", { name: tag.name });
                    return (
                      <li key={tag.id} className="flex items-center gap-1">
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-secondary/60"
                          aria-pressed={on}
                          onClick={() => onToggle(tag.id)}
                          data-testid="all-tags-row"
                          data-tag-id={tag.id}
                          data-picked={on}
                        >
                          <span className={cn("grid size-5 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-border")} aria-hidden>
                            {on && <Check className="size-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-medium">{tag.name}</span>
                          <span className="shrink-0 text-xs text-muted-foreground" data-testid="all-tags-count">
                            {playlistCount(tag.playlistIds.length)}
                          </span>
                        </button>
                        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label={renameLabel} title={renameLabel} onClick={() => setRenaming({ id: tag.id, name: tag.name })} data-testid="all-tags-rename">
                          <Pencil className="size-4" aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className={cn("size-8 shrink-0", tag.pinned ? "text-primary" : "text-muted-foreground")}
                          aria-label={pinLabel}
                          title={pinLabel}
                          aria-pressed={tag.pinned}
                          onClick={() => onPin(tag.id, !tag.pinned)}
                          data-testid="all-tags-pin"
                          data-pinned={tag.pinned}
                        >
                          {tag.pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}
                        </Button>
                        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground hover:text-destructive" aria-label={deleteLabel} title={deleteLabel} onClick={() => setDeleting(tag)} data-testid="all-tags-delete">
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          <nav className="flex max-h-[60vh] min-h-0 shrink-0 flex-col overflow-y-auto text-xs font-bold" data-testid="all-tags-index">
            {groups.map((group) => (
              <button key={group.letter} type="button" className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-secondary/60 hover:text-foreground" onClick={() => jump(group.letter)} data-testid="all-tags-letter">
                {group.letter}
              </button>
            ))}
          </nav>
        </div>
        <ParrotConfirmDialog
          open={merging !== null}
          onOpenChange={(next) => !next && setMerging(null)}
          title={merging ? t("playlists.mergeTagTitle", { from: merging.from.name, into: merging.into.name }) : ""}
          body={merging ? t("playlists.mergeTagBody", { from: merging.from.name, into: merging.into.name }) : ""}
          confirmLabel={t("playlists.mergeTag")}
          cancelLabel={t("playlists.cancel")}
          onConfirm={() => merging && onRename(merging.from.id, merging.name)}
          testId="all-tags-merge-confirm"
        />
        <ParrotConfirmDialog
          open={deleting !== null}
          onOpenChange={(next) => !next && setDeleting(null)}
          title={deleting ? t("playlists.deleteTagTitle", { name: deleting.name }) : ""}
          body={deleting ? t("playlists.deleteTagBody", { name: deleting.name, playlists: playlistCount(deleting.playlistIds.length) }) : ""}
          confirmLabel={t("playlists.deleteTagConfirm")}
          cancelLabel={t("playlists.cancel")}
          onConfirm={() => {
            if (!deleting) return;
            console.info("[parrot-tags] tag deleted", JSON.stringify({ tagId: deleting.id, playlists: deleting.playlistIds.length }));
            onDelete(deleting.id);
          }}
          testId="all-tags-delete-confirm"
        />
      </DialogContent>
    </Dialog>
  );
}

/** One tag on By tag: its name, how many playlists carry it, ▶ to play them all; a click opens its playlists. */
export function ParrotTagTile({ tag, detail, playLabel, onOpen, onPlay }: { tag: Pick<ParrotTag, "id" | "name">; detail: string; playLabel: string; onOpen: () => void; onPlay: () => void }) {
  return (
    <li className="group relative">
      <button
        type="button"
        className="flex aspect-[2/1] w-full flex-col justify-end rounded-[calc(var(--radius)-2px)] border border-border bg-secondary/40 p-4 text-left transition group-hover:-translate-y-0.5 group-hover:border-primary/60"
        onClick={onOpen}
        data-testid="tag-tile"
        data-tag-id={tag.id}
      >
        <span className="truncate text-lg font-bold">{tag.name}</span>
        <span className="truncate text-xs text-muted-foreground" data-testid="tag-tile-count">
          {detail}
        </span>
      </button>
      <Button
        type="button"
        size="icon"
        className="absolute right-3 top-3 size-10 rounded-full shadow"
        aria-label={playLabel}
        title={playLabel}
        onClick={onPlay}
        data-testid="tag-tile-play"
      >
        <Play className="size-4 fill-current" aria-hidden />
      </Button>
    </li>
  );
}

/** "＋ Tag" on a playlist's page: every tag to put on it or take off, and a field that makes a new one. */
export function ParrotTagPickerDialog({
  open,
  onOpenChange,
  title,
  tags,
  carried,
  onToggle,
  onMake,
  t,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  tags: readonly ParrotTag[];
  /** The ids of the tags the playlist carries. */
  carried: readonly string[];
  onToggle: (tag: ParrotTag, on: boolean) => void;
  /** A name typed in the field: an existing tag of that name is reused. */
  onMake: (name: string) => void;
  t: ParrotPlaylistText;
}) {
  const [name, setName] = useState("");
  useEffect(() => {
    if (open) setName("");
  }, [open]);
  const sorted = useMemo(() => tagsAtoZ(tags).flatMap((group) => group.tags), [tags]);
  const clean = cleanTagName(name);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!clean) return;
    onMake(clean);
    setName("");
  };
  const existing = clean ? findTagByName(tags, clean) : undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col" closeLabel={t("playlists.done")} data-testid="tag-picker-dialog">
        <DialogHeader>
          <DialogTitle className="pr-6">{title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex gap-2">
          <Input value={name} onChange={(event) => setName(event.target.value)} aria-label={t("playlists.tagName")} placeholder={t("playlists.newTag")} maxLength={60} autoFocus data-testid="tag-picker-input" />
          <Button type="submit" disabled={!clean || (existing !== undefined && carried.includes(existing.id))} data-testid="tag-picker-make">
            {t("playlists.makeTag")}
          </Button>
        </form>
        <ul className="-mx-2 max-h-[50vh] min-h-0 flex-1 overflow-y-auto" data-testid="tag-picker-list">
          {sorted.map((tag) => {
            const on = carried.includes(tag.id);
            return (
              <li key={tag.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-secondary/60"
                  aria-pressed={on}
                  onClick={() => onToggle(tag, !on)}
                  data-testid="tag-picker-choice"
                  data-tag-id={tag.id}
                  data-on={on}
                >
                  <span className={cn("grid size-5 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-border")} aria-hidden>
                    {on && <Check className="size-3.5" />}
                  </span>
                  <span className="truncate font-medium">{tag.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** What `useParrotPlaylistTags` gives the app: the pieces it places where its layout wants them. */
export type ParrotPlaylistTags<Playlist extends ParrotPlaylist> = {
  mode: ParrotPlaylistsMode;
  picked: readonly string[];
  /** Opens a tag's playlists: All playlists with only that tag picked (a By tag tile, the search palette). */
  openTag: (tagId: string) => void;
  /** The playlists All playlists shows: those carrying every picked tag. */
  shown: (playlists: readonly Playlist[]) => Playlist[];
  /** The names of a playlist's tags, for its tile's stamps. */
  stamps: (playlistId: string) => string[];
  /** The switch and, on All playlists, the chip line: the top of the Playlists page. */
  bar: ReactNode;
  /** On All playlists with tags picked and no playlist carrying them all: the line saying so. */
  noMatch: (shownCount: number) => ReactNode;
  /** The By tag tiles (or the line saying there is no tag yet). */
  byTag: ReactNode;
  /** A playlist's tags as chips with "＋ Tag", under its title. */
  pageChips: (playlist: Playlist) => ReactNode;
  /** "Edit tags…" for a playlist tile's "…" menu: opens the same picker as the page's "＋ Tag". */
  editTagsItem: (playlist: Playlist) => ParrotMenuItem;
  dialogs: ReactNode;
};

/**
 * Tags on the Playlists page and a playlist's page as the desktop app and the web player show them (PAR-PL-06). Call
 * it where the search palette is, so the palette's `onOpenTag` can use `openTag`. `save` is the playlist editor's.
 */
export function useParrotPlaylistTags<Playlist extends ParrotPlaylist>({
  tags,
  playlists,
  save,
  t,
  playlistCount,
  onPlay,
  onOpenPlaylists,
  name = (playlist) => playlist.name,
}: {
  tags: readonly ParrotTag[];
  /** Every playlist in the Playlists page's order: ▶ on a tag plays its playlists in this order. */
  playlists: readonly Playlist[];
  save: (edits: ParrotPlaylistEdit[]) => Promise<boolean>;
  t: ParrotPlaylistText;
  /** "3 playlists" in the app's language. */
  playlistCount: (n: number) => string;
  /** Plays these songs (ids, in order) from the first. */
  onPlay: (trackIds: string[]) => void;
  /** Shows the Playlists page (opening a tag from elsewhere). */
  onOpenPlaylists: () => void;
  /** A playlist's shown name (Liked songs in the app's language). */
  name?: (playlist: Playlist) => string;
}): ParrotPlaylistTags<Playlist> {
  const [mode, setMode] = useState<ParrotPlaylistsMode>("all");
  const [pickedRaw, setPicked] = useState<string[]>([]);
  const [allTagsOpen, setAllTagsOpen] = useState(false);
  const [picking, setPicking] = useState<Playlist | null>(null);
  // A tag deleted (here or on another device) is no longer picked.
  const picked = useMemo(() => pickedRaw.filter((id) => tags.some((tag) => tag.id === id)), [pickedRaw, tags]);
  const byId = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags]);

  const toggle = (tagId: string) => {
    const on = !picked.includes(tagId);
    setPicked(on ? [...picked, tagId] : picked.filter((id) => id !== tagId));
    // Picking a tag as a filter is a use: it moves up the line (PAR-PL-06).
    if (on) void save([{ kind: "useTag", tagIds: [tagId] }]);
  };
  const openTag = (tagId: string) => {
    setMode("all");
    setPicked([tagId]);
    onOpenPlaylists();
    void save([{ kind: "useTag", tagIds: [tagId] }]);
  };
  const stamps = (playlistId: string) => playlistTags(tags as ParrotTag[], playlistId).map((tag) => tag.name);

  const bar = (
    <div className="mb-6 flex min-w-0 items-center gap-3" data-testid="playlists-tag-bar">
      <ParrotPlaylistsModeSwitch mode={mode} onMode={setMode} t={t} />
      {mode === "all" && tags.length > 0 && <ParrotTagChipLine tags={tags} picked={picked} onToggle={toggle} onAllTags={() => setAllTagsOpen(true)} t={t} />}
    </div>
  );
  const noMatch = (shownCount: number) =>
    picked.length > 0 && shownCount === 0 ? (
      <p className="flex items-center gap-3 text-sm text-muted-foreground" data-testid="playlists-no-tag-match">
        {t("playlists.noTagMatch")}
        <Button type="button" variant="outline" size="sm" onClick={() => setPicked([])} data-testid="playlists-clear-tags">
          {t("playlists.clearTags")}
        </Button>
      </p>
    ) : null;
  const sortedTags = useMemo(() => tagsAtoZ(tags as ParrotTag[]).flatMap((group) => group.tags), [tags]);
  const byTag =
    tags.length === 0 ? (
      <div className="flex flex-wrap items-center gap-3" data-testid="playlists-no-tags">
        <p className="text-sm text-muted-foreground">{t("playlists.noTags")}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => setAllTagsOpen(true)} data-testid="playlists-new-tag">
          <Plus className="size-4" aria-hidden /> {t("playlists.newTag")}
        </Button>
      </div>
    ) : (
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4" data-testid="tag-tiles">
        {sortedTags.map((tag) => (
          <ParrotTagTile
            key={tag.id}
            tag={tag}
            detail={playlistCount(tag.playlistIds.length)}
            playLabel={t("playlists.playTag", { name: tag.name })}
            onOpen={() => openTag(tag.id)}
            onPlay={() => {
              const ids = tagSongIds(playlists, tag);
              if (ids.length > 0) onPlay(ids);
            }}
          />
        ))}
      </ul>
    );
  const pageChips = (playlist: Playlist) => (
    <div className="flex flex-wrap items-center gap-2" data-testid="playlist-tags">
      {playlistTags(tags as ParrotTag[], playlist.id).map((tag) => (
        <span key={tag.id} className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-secondary/40 pl-3 pr-1 text-sm font-medium" data-testid="playlist-tag-chip" data-tag-id={tag.id}>
          {tag.name}
          <button
            type="button"
            className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label={t("playlists.removeTag", { name: tag.name })}
            title={t("playlists.removeTag", { name: tag.name })}
            onClick={() => void save([{ kind: "untag", id: playlist.id, tagId: tag.id }])}
            data-testid="playlist-tag-remove"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ))}
      <button
        type="button"
        className="inline-flex h-7 items-center gap-1 rounded-full border border-dashed border-border px-3 text-sm font-medium text-muted-foreground hover:border-primary hover:text-primary"
        aria-label={t("playlists.addTag")}
        onClick={() => setPicking(playlist)}
        data-testid="playlist-tag-add"
      >
        <Plus className="size-3.5" aria-hidden />
        {t("playlists.tag")}
      </button>
    </div>
  );
  const dialogs = (
    <>
      <ParrotAllTagsDialog
        open={allTagsOpen}
        onOpenChange={setAllTagsOpen}
        tags={tags}
        picked={picked}
        onToggle={toggle}
        onPin={(tagId, pinned) => void save([{ kind: "pinTag", tagId, pinned }])}
        onCreate={(tagName) => void save([{ kind: "createTag", tagId: `tag-${crypto.randomUUID()}`, name: tagName }])}
        onRename={(tagId, tagName) => void save([{ kind: "renameTag", tagId, name: tagName }])}
        onDelete={(tagId) => void save([{ kind: "deleteTag", tagId }])}
        playlistCount={playlistCount}
        t={t}
      />
      <ParrotTagPickerDialog
        open={picking !== null}
        onOpenChange={(next) => !next && setPicking(null)}
        title={t("playlists.addTagTitle", { name: picking ? name(picking) : "" })}
        tags={tags}
        carried={picking ? tags.filter((tag) => tag.playlistIds.includes(picking.id)).map((tag) => tag.id) : []}
        onToggle={(tag, on) => picking && void save([on ? { kind: "tag", id: picking.id, tagId: tag.id } : { kind: "untag", id: picking.id, tagId: tag.id }])}
        onMake={(name) => picking && void save([newTagEdit(picking.id, name, tags, () => `tag-${crypto.randomUUID()}`)])}
        t={t}
      />
    </>
  );

  return {
    mode,
    picked,
    openTag,
    shown: (list) => (mode === "all" ? filterPlaylistsByTags(list, tags as ParrotTag[], picked.filter((id) => byId.has(id))) : [...list]),
    stamps,
    bar,
    noMatch,
    byTag,
    pageChips,
    editTagsItem: (playlist) => ({
      id: "edit-tags",
      label: t("playlists.editTags"),
      icon: <Tag className="h-4 w-4" />,
      separatorBefore: true,
      onSelect: () => setPicking(playlist),
      testId: "playlist-edit-tags",
    }),
    dialogs,
  };
}
