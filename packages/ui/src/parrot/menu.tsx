/**
 * The "…" button and the small list of actions it opens, shared by Parrot's browser-engine apps (desktop renderer and
 * web player): the album page's "…" in the approved design (PAR-LOOK-01), the "…" on album and artist tiles and on
 * every song row (PAR-PLAY-14), which a right-click on the row also opens where the pointer is. The list closes on a
 * pick, on Escape and on a click outside it; arrow keys, Home and End move between items, and the focus goes back to
 * what opened it (the "…", or the row that was right-clicked).
 */
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { Ellipsis } from "lucide-react";
import { RenderBoundary } from "../render-boundary";
import { cn } from "../utils";

export type ParrotMenuItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  /** Drawn in red (delete). */
  destructive?: boolean;
  /** A thin line above this item, to set a group apart. */
  separatorBefore?: boolean;
  disabled?: boolean;
  testId?: string;
};

/** Opens the list from outside its button: a right-click on a song row opens the row's "…" list at the pointer. */
export type ParrotMenuHandle = {
  /** Opens the list with its corner at (x, y) in the window; `opener` takes the focus back when it closes. */
  openAt: (x: number, y: number, opener?: HTMLElement | null) => void;
};

type ParrotMenuProps = {
  /** The button's name for screen readers and on hover ("More"). */
  label: string;
  /** The actions, or a function that gives them, run only while the list is open (a long song list builds none). */
  items: ParrotMenuItem[] | (() => ParrotMenuItem[]);
  testId?: string;
  onOpenChange?: (open: boolean) => void;
  triggerClassName?: string;
  /** Which edge of the button the list lines up with. */
  align?: "start" | "end";
  /** What the button shows instead of the "…" icon (the library's sort button: its icon and the picked order). */
  trigger?: ReactNode;
  handle?: Ref<ParrotMenuHandle>;
};

const MENU_GAP = 8;

export function ParrotMenu({ label, items, testId = "parrot-menu", onOpenChange, triggerClassName, align = "start", trigger, handle }: ParrotMenuProps) {
  const [open, setOpenState] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Where the list was opened from: its own button, or a point (a right-click) and the element that takes the focus back.
  const from = useRef<{ x: number; y: number; opener: HTMLElement | null } | null>(null);
  // The list is drawn on top of the page (a portal, fixed in the window), so a tile row that hides its overflow or a
  // card that moves on hover never cuts it: it opens under the button, or over it when the window has no room below.
  const [place, setPlace] = useState<CSSProperties>({});
  // Counts the openings at a point, so a second right-click while the list is open places it again.
  const [pointOpenings, setPointOpenings] = useState(0);
  const menuId = useId();
  const setOpen = (next: boolean) => {
    if (next && !from.current) {
      const rect = root.current!.getBoundingClientRect();
      setPlace(align === "end" ? { top: rect.bottom + MENU_GAP, right: window.innerWidth - rect.right } : { top: rect.bottom + MENU_GAP, left: rect.left });
    }
    if (!next) {
      if (open) console.info("[parrot] menu closed", testId);
      // A list opened at a point forgets that point once closed: the next "…" click opens it under the button again.
      from.current = null;
    }
    setOpenState(next);
    onOpenChange?.(next);
  };
  /** Closes the list and gives the focus back to what opened it, so the keyboard carries on from there. */
  const closeAndReturn = () => {
    const opener = from.current ? from.current.opener : button.current;
    setOpen(false);
    opener?.focus();
  };

  useImperativeHandle(handle, () => ({
    openAt: (x, y, opener) => {
      console.info("[parrot] menu opened at point", testId, Math.round(x), Math.round(y));
      from.current = { x, y, opener: opener ?? null };
      setPlace({ top: y, left: x });
      setPointOpenings((count) => count + 1);
      setOpen(true);
    },
  }));

  useLayoutEffect(() => {
    if (!open || !list.current || !root.current) return;
    const height = list.current.offsetHeight;
    const point = from.current;
    if (point) {
      // At the pointer: moved left or up just enough to stay inside the window.
      const width = list.current.offsetWidth;
      setPlace({ top: Math.max(0, Math.min(point.y, window.innerHeight - height)), left: Math.max(0, Math.min(point.x, window.innerWidth - width)) });
      return;
    }
    const rect = root.current.getBoundingClientRect();
    if (rect.bottom + MENU_GAP + height > window.innerHeight && rect.top - MENU_GAP - height >= 0) setPlace((current) => ({ ...current, top: rect.top - MENU_GAP - height }));
  }, [open, pointOpenings]);

  useEffect(() => {
    if (!open) return;
    // Without preventScroll the browser may scroll the page to the item, and that scroll would close the list at once.
    list.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
    // Where the "…" (or the row it sits in, for a right-click) was when the list opened: a scroll that leaves it there
    // (the page nudged by the browser, a list elsewhere scrolled) keeps the list, since it still sits by what opened it.
    const anchor = root.current?.getBoundingClientRect();
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (root.current?.contains(target) || list.current?.contains(target)) return;
      console.info("[parrot] menu closing: pointer outside", testId);
      setOpen(false);
    };
    // The list stays where the button was: a scroll or a resize closes it rather than leaving it floating.
    const onMove = (event: Event) => {
      const target = event.target;
      const where = target instanceof Element ? `${target.tagName.toLowerCase()}${target.getAttribute("data-testid") ? `[${target.getAttribute("data-testid")}]` : ""}` : "window";
      if (event.type === "scroll" && anchor && root.current) {
        const now = root.current.getBoundingClientRect();
        const dx = Math.abs(now.left - anchor.left);
        const dy = Math.abs(now.top - anchor.top);
        if (dx <= 1 && dy <= 1) {
          console.info("[parrot] menu stays open: scroll left its opener in place", testId, where);
          return;
        }
        console.info("[parrot] menu closing on scroll", testId, where, `moved ${Math.round(dx)},${Math.round(dy)}`);
      } else {
        console.info("[parrot] menu closing on", event.type, testId, where);
      }
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
    // setOpen only wraps state and the caller's callback.
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") {
      // The row under the list never sees this Escape (no other handler closes or leaves anything on it).
      event.stopPropagation();
      closeAndReturn();
      return;
    }
    if (event.key === "Tab") {
      // Tab leaves the list from where it was opened, to the control after (or before) the "…".
      closeAndReturn();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : event.key === "ArrowDown" ? (at + 1) % buttons.length : (at - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return (
    <div ref={root} className="relative inline-flex" onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={(event) => {
          event.stopPropagation();
          from.current = null;
          if (!open) console.info("[parrot] menu opened", testId);
          setOpen(!open);
        }}
        className={cn(
          "inline-flex h-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          trigger ? "gap-2 whitespace-nowrap rounded-xl px-3 text-sm font-semibold text-foreground" : "w-11",
          triggerClassName,
        )}
        data-testid={testId}
      >
        {trigger ?? <Ellipsis className="h-5 w-5" aria-hidden />}
      </button>
      {open && (
        // UX-CRASH-01: a crash inside the list closes the menu; the window guard says why.
        <RenderBoundary name="menu" onDismiss={() => setOpen(false)}>
        {createPortal(
        <div
          ref={list}
          id={menuId}
          role="menu"
          aria-label={label}
          style={place}
          className="fixed z-50 min-w-52 rounded-xl border border-border/60 bg-popover p-1.5 text-popover-foreground shadow-2xl shadow-black/50"
          data-testid={`${testId}-list`}
          // React carries the list's events to the components around the "…" (a song row): a click on the list's edge
          // or on a disabled item must not reach the row and play it (PAR-PLAY-10).
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {(typeof items === "function" ? items() : items).map((item) => (
            <div key={item.id}>
              {item.separatorBefore && <div role="separator" className="my-1 h-px bg-border/60" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  console.info("[parrot] menu pick", testId, item.id);
                  // Focus back first, so a dialog the action opens gives it back to the "…" (or the row) when it closes.
                  closeAndReturn();
                  item.onSelect();
                }}
                className={cn(
                  "flex w-full items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-white/5 focus-visible:bg-white/10 focus-visible:outline-none disabled:opacity-50",
                  item.destructive && "text-destructive",
                )}
                data-testid={item.testId ?? `${testId}-${item.id}`}
              >
                {item.icon && <span className="flex h-4 w-4 items-center justify-center" aria-hidden>{item.icon}</span>}
                {item.label}
              </button>
            </div>
          ))}
        </div>,
          document.body
        )}
        </RenderBoundary>
      )}
    </div>
  );
}
