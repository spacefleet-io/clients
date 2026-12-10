import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopTopNavFrame, DesktopTopNavLabel, type DesktopTopNavFit } from "../src/components/desktop-top-nav-frame";
import { DesktopTopNavMenu, type DesktopTopNavMenuEntry } from "../src/components/desktop-top-nav-menu";
import { DesktopTopNavMenuButton } from "../src/components/desktop-top-nav-menu-button";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// On assertion failure, dump the full rendered markup so a className regression
// can be diagnosed without re-rendering by hand. Wrapped in try/catch so a dump
// failure can't mask the original assertion error.
const dumpNavFrameSnapshot = (
  label: string,
  html: string,
  expectations: { mustContain?: string[]; mustNotContain?: string[] },
) => {
  try {
    console.error(`=== [top-nav-frame:${label}] rendered markup snapshot ===`);
    console.error(`html length=${html.length} chars`);
    for (const needle of expectations.mustContain ?? []) {
      console.error(`  must-contain ${JSON.stringify(needle)} present=${html.includes(needle)}`);
    }
    for (const needle of expectations.mustNotContain ?? []) {
      console.error(`  must-NOT-contain ${JSON.stringify(needle)} present=${html.includes(needle)}`);
    }
    console.error(`full html:\n${html}`);
  } catch (err) {
    console.error(`(snapshot failed: ${err instanceof Error ? err.message : String(err)})`);
  }
};

describe("desktop top nav frame", () => {
  it("[@bugfix][@regression-proof] keeps desktop nav centered while actions stay right-aligned", () => {
    console.info(`[top-nav-frame:centered] rendering DesktopTopNavFrame (default centered layout)`);
    const html = renderToStaticMarkup(
      <DesktopTopNavFrame
        brand={<div>brand</div>}
        desktopNav={<nav>nav</nav>}
        desktopActions={<div>actions</div>}
        compactActions={<div>mobile</div>}
      />
    );
    console.info(`[top-nav-frame:centered] rendered, html length=${html.length} chars`);

    const mustContain = [
      "grid-cols-[1fr_auto_1fr]",
      "justify-self-center",
      "justify-self-end",
      "w-full",
      "px-8",
    ];
    const mustNotContain = ["container", "max-w-[1400px]", "px-4", "px-6", "lg:px-8"];
    const ok =
      mustContain.every((n) => html.includes(n)) && mustNotContain.every((n) => !html.includes(n));
    if (!ok) dumpNavFrameSnapshot("centered", html, { mustContain, mustNotContain });

    expect(html).toContain("grid-cols-[1fr_auto_1fr]");
    expect(html).toContain("justify-self-center");
    expect(html).toContain("justify-self-end");
    expect(html).toContain("w-full");
    expect(html).toContain("px-8");
    expect(html).not.toContain("container");
    expect(html).not.toContain("max-w-[1400px]");
    expect(html).not.toContain("px-4");
    expect(html).not.toContain("px-6");
    expect(html).not.toContain("lg:px-8");
  });

  it("supports the trailing desktop layout for app shells that keep nav and actions grouped right", () => {
    console.info(`[top-nav-frame:trailing] rendering DesktopTopNavFrame (desktopLayout=trailing)`);
    const html = renderToStaticMarkup(
      <DesktopTopNavFrame
        brand={<div>brand</div>}
        desktopNav={<nav>nav</nav>}
        desktopActions={<div>actions</div>}
        desktopLayout="trailing"
      />
    );
    console.info(`[top-nav-frame:trailing] rendered, html length=${html.length} chars`);

    const mustContain = ["ml-auto flex items-center gap-3"];
    const mustNotContain = ["grid-cols-[1fr_auto_1fr]"];
    const ok =
      mustContain.every((n) => html.includes(n)) && mustNotContain.every((n) => !html.includes(n));
    if (!ok) dumpNavFrameSnapshot("trailing", html, { mustContain, mustNotContain });

    for (const needle of mustContain) expect(html).toContain(needle);
    for (const needle of mustNotContain) expect(html).not.toContain(needle);
  });

  // Since #1402 (UX-I18N-01) the balanced bar is a grid whose side columns never shrink below their content, so a long
  // nav label (fr/nl/de) pushes the nav aside instead of sliding under the actions; with room to spare it stays centred.
  it("supports the balanced desktop layout with left brand, centered nav, and right actions", () => {
    console.info(`[top-nav-frame:balanced] rendering DesktopTopNavFrame (desktopLayout=balanced)`);
    const html = renderToStaticMarkup(
      <DesktopTopNavFrame
        brand={<div>brand</div>}
        desktopNav={<nav>nav</nav>}
        desktopActions={<div>actions</div>}
        desktopLayout="balanced"
      />
    );
    console.info(`[top-nav-frame:balanced] rendered, html length=${html.length} chars`);

    const mustContain = [
      "grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)]",
      '<div class="flex items-center"><nav>nav</nav></div>',
      '<div class="flex items-center justify-end gap-3"><div>actions</div></div>',
    ];
    // The old absolute centring let a long nav slide under the actions.
    const mustNotContain = ["left-1/2", "-translate-x-1/2", "grid-cols-[1fr_auto_1fr]"];
    const ok =
      mustContain.every((n) => html.includes(n)) && mustNotContain.every((n) => !html.includes(n));
    if (!ok) dumpNavFrameSnapshot("balanced", html, { mustContain, mustNotContain });

    for (const needle of mustContain) expect(html).toContain(needle);
    for (const needle of mustNotContain) expect(html).not.toContain(needle);
  });

  // @req UX-NOTICE-02[badger-desktop]
  it("[@bugfix][@regression-proof] puts state signs beside the brand inside the fixed bar, at every width", () => {
    const html = renderToStaticMarkup(
      <DesktopTopNavFrame
        brand={<div>brand</div>}
        status={<span data-testid="sign">offline</span>}
        desktopNav={<nav>nav</nav>}
        desktopActions={<div>actions</div>}
        desktopLayout="balanced"
      />
    );
    console.info(`[top-nav-frame:status] ${html}`);
    const header = html.slice(0, html.indexOf("</header>"));
    const ok = header.includes('<div>brand</div><span data-testid="sign">offline</span>');
    if (!ok) dumpNavFrameSnapshot("status", html, { mustContain: ['<span data-testid="sign">'] });
    expect(ok).toBe(true);
    // Not hidden on narrow windows, and nothing but the height spacer after the header.
    expect(header).not.toMatch(/hidden[^>]*><div>brand<\/div><span/);
    expect(html.slice(html.indexOf("</header>"))).toBe('</header><div class="h-16"></div>');
  });
});

// UX-TOP-04: the bar measures what it needs (jsdom lays nothing out, so the row's widths are faked per fit) and steps
// labels → icons → burger as the window narrows, and back up only once the width a fit needed is there again.
describe("desktop top nav measured fit", () => {
  let host: HTMLDivElement;
  let root: Root;
  let windowWidth = 1200;
  // What the row needs at each fit: the labels take 900px, icons alone 700px, the burger always fits.
  const need: Record<DesktopTopNavFit, number> = { full: 900, icons: 700, menu: 300 };
  const observers: Array<() => void> = [];
  const restore: Array<() => void> = [];

  const fake = (prop: "clientWidth" | "scrollWidth", get: (el: HTMLElement) => number) => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return get(this as HTMLElement); } });
    restore.push(() => original && Object.defineProperty(HTMLElement.prototype, prop, original));
  };
  const fitOf = (el: HTMLElement) => (el.closest("header")?.getAttribute("data-top-nav-fit") ?? "full") as DesktopTopNavFit;

  beforeEach(() => {
    windowWidth = 1200;
    fake("clientWidth", () => windowWidth);
    fake("scrollWidth", (el) => Math.max(windowWidth, need[fitOf(el)]));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private cb: () => void) {}
        observe() { observers.push(this.cb); }
        disconnect() { for (let i = observers.indexOf(this.cb); i >= 0; i = observers.indexOf(this.cb)) observers.splice(i, 1); }
        unobserve() {}
      },
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    observers.length = 0;
    while (restore.length) restore.pop()!();
    vi.unstubAllGlobals();
  });

  const resize = (width: number) => {
    windowWidth = width;
    // A step re-runs the measure on the next layout; a few rounds let it settle like the real observer would.
    for (let i = 0; i < 4; i += 1) act(() => { for (const cb of [...observers]) cb(); });
    const fit = host.querySelector("header")!.getAttribute("data-top-nav-fit");
    console.info(`[top-nav-frame:fit] width=${width} fit=${fit}`);
    return fit;
  };

  const bar = (withBurger: boolean) => (
    <DesktopTopNavFrame
      brand={<div>brand</div>}
      desktopNav={<nav><button type="button" title="Bibliothèque">i<DesktopTopNavLabel>Bibliothèque</DesktopTopNavLabel></button></nav>}
      desktopActions={<div>actions</div>}
      compactActions={withBurger ? <button type="button" data-testid="burger">≡</button> : undefined}
      desktopLayout="balanced"
    />
  );

  // @req UX-TOP-04[badger-desktop]
  // @req UX-TOP-04[parrot]
  it("drops the labels, then everything but the burger, and comes back only once the room is there", () => {
    act(() => root.render(bar(true)));
    expect(resize(1200)).toBe("full");
    const label = () => host.querySelector("nav span")!;
    const compact = () => host.querySelector('[data-testid="top-nav-compact-actions"]')!;
    expect(label().className).not.toContain("sr-only");
    expect(compact().className).toBe("hidden");

    expect(resize(836)).toBe("icons");
    expect(label().className).toBe("sr-only");
    expect(compact().className).toBe("hidden");

    expect(resize(640)).toBe("menu");
    expect(compact().className).not.toContain("hidden");
    // The tabs and actions stay mounted (hidden), so a panel they opened keeps its state.
    expect(host.querySelector("nav")).not.toBeNull();
    expect(host.querySelector("nav")!.parentElement!.className).toBe("hidden");

    // Hysteresis: 680px is wider than the burger needs but narrower than the icons needed, so it stays a burger.
    expect(resize(680)).toBe("menu");
    expect(resize(700)).toBe("icons");
    expect(resize(880)).toBe("icons");
    expect(resize(900)).toBe("full");
  });

  // @req UX-TOP-04[badger-desktop]
  it("stays at icons when the app gives no burger to fall back on", () => {
    act(() => root.render(bar(false)));
    expect(resize(500)).toBe("icons");
    expect(host.querySelector('[data-testid="top-nav-compact-actions"]')).toBeNull();
  });
});

describe("desktop top nav menu sheet", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  // @req UX-TOP-04[badger-desktop]
  // @req UX-TOP-04[parrot]
  it("lists every tab and action as a button, and a pick closes the sheet before it acts", () => {
    const picked: string[] = [];
    const Harness = () => {
      const [open, setOpen] = useState(false);
      const ref = useRef<HTMLButtonElement>(null);
      const entry = (id: string, extra?: Partial<DesktopTopNavMenuEntry>): DesktopTopNavMenuEntry => ({
        id,
        label: `label-${id}`,
        icon: <i />,
        onSelect: () => picked.push(`${id}:${open ? "open" : "closed"}`),
        testId: `top-nav-menu-${id}`,
        ...extra,
      });
      return (
        <>
          <DesktopTopNavMenuButton ref={ref} label="Open menu" open={open} onOpen={() => setOpen(true)} />
          <DesktopTopNavMenu
            open={open}
            onOpenChange={setOpen}
            triggerRef={ref}
            logoSrc="logo.png"
            title="App"
            navLabel="App navigation"
            description="Menu"
            nav={[entry("home", { active: true }), entry("library", { disabled: true })]}
            actions={[entry("search"), entry("settings")]}
          />
        </>
      );
    };
    act(() => root.render(<Harness />));
    const burger = host.querySelector<HTMLButtonElement>('[data-testid="top-nav-menu-button"]')!;
    expect(burger.getAttribute("aria-label")).toBe("Open menu");
    act(() => burger.click());
    const sheet = document.querySelector('[data-testid="top-nav-menu"]')!;
    expect(sheet).not.toBeNull();
    const ids = Array.from(sheet.querySelectorAll<HTMLButtonElement>("[data-testid^='top-nav-menu-']")).map((b) => [b.tagName, b.dataset.testid, b.disabled]);
    console.info(`[top-nav-menu] entries ${JSON.stringify(ids)}`);
    expect(ids).toEqual([
      ["BUTTON", "top-nav-menu-home", false],
      ["BUTTON", "top-nav-menu-library", true],
      ["BUTTON", "top-nav-menu-search", false],
      ["BUTTON", "top-nav-menu-settings", false],
    ]);
    expect(sheet.querySelector('[data-testid="top-nav-menu-home"]')!.getAttribute("aria-current")).toBe("page");
    act(() => sheet.querySelector<HTMLButtonElement>('[data-testid="top-nav-menu-search"]')!.click());
    expect(picked).toEqual(["search:open"]);
    expect(document.querySelector('[data-testid="top-nav-menu"]')).toBeNull();
  });
});
