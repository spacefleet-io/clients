import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * How much of the bar fits the window (UX-TOP-04): every tab with its label, the tabs as icons only, or nothing but
 * the brand, the state signs and the burger that opens the menu sheet (`compactActions`).
 */
export type DesktopTopNavFit = "full" | "icons" | "menu";

const DesktopTopNavFitContext = createContext<DesktopTopNavFit>("full");

/** The bar's fit of the moment, for a tab that drops its label to an icon (`DesktopTopNavLabel`). */
export const useDesktopTopNavFit = () => useContext(DesktopTopNavFitContext);

/**
 * A tab's label: shown when the whole bar fits, read out only (and given as the tab's tooltip by the app) once the bar
 * has turned its tabs into icons (UX-TOP-04).
 */
export function DesktopTopNavLabel({ children }: { children: ReactNode }) {
  const fit = useDesktopTopNavFit();
  return <span className={fit === "full" ? undefined : "sr-only"}>{children}</span>;
}

type DesktopTopNavFrameProps = {
  brand: ReactNode;
  // Small lasting state signs (offline chip, "Syncing") beside the brand: inside the fixed bar, so they never push
  // the page down (UX-NOTICE-02). Shown at every window width.
  status?: ReactNode;
  desktopNav?: ReactNode;
  desktopActions?: ReactNode;
  /** What stands in for the nav and the actions once even icons do not fit: the burger and its sheet (UX-TOP-04). */
  compactActions?: ReactNode;
  reserveHeight?: boolean;
  desktopLayout?: "centered" | "trailing" | "balanced";
};

const FITS: readonly DesktopTopNavFit[] = ["full", "icons", "menu"];

const logFit = (data: Record<string, unknown>) => console.info("desktop-shell.top-nav.fit", JSON.stringify(data));

/**
 * The bar measures itself rather than following CSS breakpoints, since how wide it needs to be depends on the
 * language, the state signs and the app (UX-TOP-04). When its row overflows it remembers the width that fit needed
 * and steps down a fit (labels → icons → menu); it steps back up only once the window is at least that wide again, so
 * it never flips back and forth. Without `ResizeObserver` (a test or a server render) it stays at its full fit.
 */
const useMeasuredFit = (canMenu: boolean, watchKey: string) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<DesktopTopNavFit>("full");
  const needs = useRef<Partial<Record<DesktopTopNavFit, number>>>({});
  const lowest = canMenu ? 2 : 1;

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const check = () => {
      const width = row.clientWidth;
      const used = row.scrollWidth;
      const index = FITS.indexOf(fit);
      if (used > width + 1 && index < lowest) {
        needs.current[fit] = used;
        const next = FITS[index + 1]!;
        logFit({ from: fit, to: next, width, needed: used });
        setFit(next);
        return;
      }
      if (index === 0 || width === 0) return;
      const upper = FITS[index - 1]!;
      const need = needs.current[upper];
      if (need === undefined || width >= need) {
        logFit({ from: fit, to: upper, width, needed: need ?? null });
        setFit(upper);
      }
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(row);
    for (const child of Array.from(row.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [fit, lowest, watchKey]);

  // A fit the bar can no longer reach (the app took its burger away) steps back up.
  const shown = FITS.indexOf(fit) > lowest ? FITS[lowest]! : fit;
  return { rowRef, fit: shown };
};

export const DesktopTopNavFrame = ({
  brand,
  status,
  desktopNav,
  desktopActions,
  compactActions,
  reserveHeight = true,
  desktopLayout = "centered",
}: DesktopTopNavFrameProps) => {
  const hasDesktopSlots = Boolean(desktopNav || desktopActions);
  const { rowRef, fit } = useMeasuredFit(Boolean(compactActions), `${hasDesktopSlots}:${Boolean(status)}`);
  const menu = fit === "menu";
  // Balanced: brand | nav | actions in a grid whose side columns never shrink
  // below their content, so a long nav label (fr/nl/de) pushes the nav aside
  // instead of sliding under the actions, and the row overflows (and so steps its fit down) rather than overlapping;
  // with room to spare the nav stays centred.
  const balancedGrid = hasDesktopSlots && desktopLayout === "balanced" && !menu;
  // Both the wide slots and the burger stay mounted, so a panel opened from either keeps its state as the fit changes.
  const slot = (classes: string) => (menu ? "hidden" : classes);
  return (
    <DesktopTopNavFitContext.Provider value={fit}>
      {/* data-screen-chrome: the top bar every page draws is not the page's content (UX-CRASH-03, a blank screen). */}
      <header className="fixed inset-x-0 top-0 z-40 w-full border-b border-[#30363d] bg-[#0d1117]/85" data-top-nav-fit={fit} data-screen-chrome>
        <div
          ref={rowRef}
          className={
            balancedGrid
              ? "grid h-16 w-full grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)] items-center gap-3 px-8"
              : "flex h-16 w-full items-center gap-3 px-8"
          }
        >
          <div className={menu ? "flex min-w-0 items-center gap-3" : "flex shrink-0 items-center gap-3"}>
            {brand}
            {status}
          </div>
          {hasDesktopSlots ? (
            desktopLayout === "trailing" ? (
              <div className={slot("ml-auto flex items-center gap-3")}>
                {desktopNav}
                {desktopActions}
              </div>
            ) : desktopLayout === "balanced" ? (
              <>
                <div className={slot("flex items-center")}>{desktopNav}</div>
                <div className={slot("flex items-center justify-end gap-3")}>{desktopActions}</div>
              </>
            ) : (
              <div className={slot("grid flex-1 grid-cols-[1fr_auto_1fr] items-center")}>
                <div />
                <div className="justify-self-center">{desktopNav}</div>
                <div className="justify-self-end">{desktopActions}</div>
              </div>
            )
          ) : (
            <div className="flex flex-1" />
          )}
          {compactActions ? (
            <div className={menu ? "ml-auto flex shrink-0 items-center gap-2" : "hidden"} data-testid="top-nav-compact-actions">
              {compactActions}
            </div>
          ) : null}
        </div>
      </header>
      {reserveHeight ? <div className="h-16" /> : null}
    </DesktopTopNavFitContext.Provider>
  );
};
