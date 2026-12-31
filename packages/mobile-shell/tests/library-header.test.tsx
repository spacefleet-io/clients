/**
 * @test-id MOBILE-SHELL-LIBRARY-HEADER-001
 * @level component
 * @why Chris 2026-11-21 (morning review) picked layout A of the phone library header drafts for Badger and Parrot:
 *   the switch, Filter with a count badge and Sort on one row, as on desktop, still fitting at a large font size. The
 *   drafts' layouts B (labelled buttons on a second row) and C (one "Filter & sort" button, applied chips) are gone.
 *   Rendered with react-test-renderer: react-native is replaced by host-element stand-ins.
 *
 * @req UX-LIB-04
 * @req PAR-LIB-09
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles },
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  useWindowDimensions: () => ({ width: 360, height: 780, scale: 3, fontScale: 1 }),
}));
vi.mock("react-native-svg", () => ({ default: "Svg", Defs: "Defs", LinearGradient: "LinearGradient", Rect: "Rect", Stop: "Stop" }));
vi.mock("lucide-react-native", () => ({ ArrowDownUp: "icon:ArrowDownUp", ListFilter: "icon:ListFilter" }));
vi.mock("../src/components/mobile-bottom-sheet", () => ({ MobileBottomSheet: "MobileBottomSheet", MobileSheetScrollView: "MobileSheetScrollView" }));
vi.mock("../src/theme", () => ({
  useMobileShellTheme: () => ({
    colors: { accent: "#f5c518", bg: "#000000", border: "#333333", surface: "#111111", text: "#ffffff", textMuted: "#999999" },
    accentTextHex: "#1a1a1a",
  }),
}));

import { MOBILE_SEGMENT_MIN_FONT_SIZE, MobileLibraryCounts, MobileLibraryHeader, MobileLibrarySegmented, mobileSegmentLabelScale } from "../src/components/mobile-library-row";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SUITE = "[MOBILE-SHELL-LIBRARY-HEADER-001]";
let tree: ReactTestRenderer | null = null;

const flat = (style: unknown): Record<string, unknown> =>
  typeof style === "function"
    ? flat(style({ pressed: false }))
    : Array.isArray(style)
      ? Object.assign({}, ...style.flat(Infinity).filter(Boolean).map(flat))
      : ((style as Record<string, unknown>) ?? {});
const text = (node: ReactTestInstance | string): string => (typeof node === "string" ? node : node.children.map(text).join(""));
const byId = (id: string) => tree!.root.findAll((n) => typeof n.type === "string" && n.props.testID === id);

const calls = { filter: 0, sort: 0, clear: 0 };
const mount = (filterCount: number, tools?: boolean) => {
  calls.filter = calls.sort = calls.clear = 0;
  act(() => {
    tree = create(
      <MobileLibraryHeader
        switcher={
          <MobileLibrarySegmented
            options={[
              { id: "albums", label: "Albums", testID: "library-tab-albums" },
              { id: "artists", label: "Artists", testID: "library-tab-artists" },
              { id: "songs", label: "Songs", testID: "library-tab-songs" },
            ]}
            value="albums"
            onChange={() => undefined}
          />
        }
        counts={filterCount > 0 ? [{ n: 3, text: "3 of 14 albums" }] : [{ n: 14, text: "14 albums" }, { n: 153, text: "153 songs" }]}
        language="en"
        filterCount={filterCount}
        tools={tools}
        onOpenFilter={() => void calls.filter++}
        onOpenSort={() => void calls.sort++}
        onClear={() => void calls.clear++}
        labels={{ filter: "Filter", sort: "Sort", clear: "Clear", filterActive: (count) => `Filter, ${count} on` }}
      />,
    );
  });
  return tree!;
};

afterEach(() => {
  act(() => tree?.unmount());
  tree = null;
});

describe("the phone library header is layout A (UX-LIB-04)", () => {
  it("@req UX-I18N-17 sets the thousands apart as the language does, and still colours the number", () => {
    act(() => {
      tree = create(<MobileLibraryCounts language="de" counts={[{ n: 1385, text: "1385 Bücher" }]} />);
    });
    expect(text(byId("library-counts")[0]!)).toBe("1.385 Bücher");
    expect(tree!.root.findAll((n) => typeof n.type === "string" && text(n) === "1.385")).not.toHaveLength(0);
  });

  it("@req UX-LIB-04 one row holds the switch, then Filter, then Sort; the counts sit on the line under it", () => {
    mount(0);
    const [header] = byId("library-header");
    const [row, under] = header!.children as ReactTestInstance[];
    const rowParts = (row!.children as ReactTestInstance[]).map((child) =>
      child.props.testID ?? (child.findAll((n) => n.props.testID === "library-tabs").length > 0 ? "switch" : String(child.type)),
    );
    console.info(SUITE, "row", JSON.stringify({ rowParts, rowStyle: flat(row!.props.style), counts: text(byId("library-counts")[0]!) }));
    expect(flat(row!.props.style)).toMatchObject({ flexDirection: "row" });
    expect(rowParts).toEqual(["switch", "library-filter-button", "library-sort-button"]);
    expect(under!.findAll((n) => n.props.testID === "library-counts")).toHaveLength(1);
    expect(text(byId("library-counts")[0]!)).toBe("14 albums  ·  153 songs");
    // Icon buttons only: no "Filter & sort" button, no labelled buttons, no applied-pick chips (layouts B and C).
    expect(byId("library-applied-chip")).toHaveLength(0);
    for (const id of ["library-filter-button", "library-sort-button"]) expect(byId(id)[0]!.findAll((n) => String(n.type) === "Text")).toHaveLength(0);
    expect(byId("library-filter-button")[0]!.findAll((n) => String(n.type) === "icon:ListFilter")).toHaveLength(1);
    expect(byId("library-sort-button")[0]!.findAll((n) => String(n.type) === "icon:ArrowDownUp")).toHaveLength(1);
    expect(byId("library-filter-button-badge")).toHaveLength(0);
    expect(byId("library-filter-clear")).toHaveLength(0);
    expect(byId("library-filter-button")[0]!.props.accessibilityLabel).toBe("Filter");
  });

  it("@req UX-LIB-04 with filters on, Filter is filled in the accent with the count in a badge, and Clear drops them", () => {
    mount(2);
    const filter = byId("library-filter-button")[0]!;
    const badge = byId("library-filter-button-badge")[0]!;
    console.info(SUITE, "active", JSON.stringify({ style: flat(filter.props.style), label: filter.props.accessibilityLabel, badge: text(badge), badgeStyle: flat(badge.props.style) }));
    expect(flat(filter.props.style)).toMatchObject({ backgroundColor: "#f5c518", borderColor: "#f5c518" });
    expect(filter.props.accessibilityLabel).toBe("Filter, 2 on");
    expect(text(badge)).toBe("2");
    expect(flat(badge.props.style)).toMatchObject({ position: "absolute", backgroundColor: "#ffffff" });
    expect(text(byId("library-counts")[0]!)).toBe("3 of 14 albums");
    act(() => byId("library-filter-clear")[0]!.props.onPress());
    act(() => filter.props.onPress());
    act(() => byId("library-sort-button")[0]!.props.onPress());
    expect(calls).toEqual({ filter: 1, sort: 1, clear: 1 });
  });

  it("@req PAR-LIB-07[parrot] a view with nothing to filter or sort (Parrot's Genres) has the switch and counts alone", () => {
    mount(2, false);
    const rowParts = (byId("library-header")[0]!.children[0] as ReactTestInstance).children.length;
    console.info(SUITE, "no tools", JSON.stringify({ rowParts, counts: text(byId("library-counts")[0]!) }));
    expect(byId("library-tabs")).toHaveLength(1);
    expect(byId("library-filter-button")).toHaveLength(0);
    expect(byId("library-sort-button")).toHaveLength(0);
    expect(byId("library-filter-clear")).toHaveLength(0);
    expect(rowParts).toBe(1);
    expect(text(byId("library-counts")[0]!)).toBe("3 of 14 albums");
  });

  // Contract changed on purpose (fix/staging-red-tests): the badge was capped at 1.5x, which UX-A11Y-05 forbids; UX-LIB-04
  // now has the badge grow with the phone's text size, uncapped.
  it("@req UX-LIB-04 at a large font size the buttons keep their size, the badge grows with the text uncapped and each tab sizes to its label", () => {
    mount(12);
    const sizes = ["library-filter-button", "library-sort-button"].map((id) => flat(byId(id)[0]!.props.style));
    const badge = byId("library-filter-button-badge")[0]!;
    const badgeText = badge.findByType("Text" as never);
    const tab = byId("library-tab-albums")[0]!;
    console.info(SUITE, "large text", JSON.stringify({ sizes, badge: flat(badge.props.style), badgeText: { maxFontSizeMultiplier: badgeText.props.maxFontSizeMultiplier, allowFontScaling: badgeText.props.allowFontScaling }, tab: flat(tab.props.style) }));
    for (const size of sizes) expect(size).toMatchObject({ width: 42, height: 42 });
    expect(badgeText.props.maxFontSizeMultiplier).toBeUndefined();
    expect(badgeText.props.allowFontScaling).toBeUndefined();
    // A pill whatever height the text gives it.
    expect(flat(badge.props.style).borderRadius).toBeGreaterThanOrEqual(999);
    // The badge grows with a two-digit count and its text instead of clipping it.
    expect(flat(badge.props.style)).toMatchObject({ minWidth: 19, minHeight: 19 });
    expect(flat(badge.props.style).height).toBeUndefined();
    expect(flat(tab.props.style)).toMatchObject({ flexGrow: 1, flexShrink: 1, flexBasis: "auto" });
    expect(tab.findByType("Text" as never).props.numberOfLines).toBe(1);
  });

  it("@req PAR-LIB-09[parrot] four tabs stay on one line, each its label's width plus an equal share, a long label shrinking before it is cut", () => {
    // German labels: "Interpreten" is the long one PAR-LIB-09's example names.
    const tabs = [
      { id: "albums", label: "Alben" },
      { id: "artists", label: "Interpreten" },
      { id: "songs", label: "Titel" },
      { id: "genres", label: "Genres" },
    ] as const;
    act(() => {
      tree = create(
        <MobileLibrarySegmented
          options={tabs.map((tab) => ({ ...tab, testID: `library-tab-${tab.id}` }))}
          value="genres"
          onChange={() => undefined}
        />,
      );
    });
    const row = byId("library-tabs")[0]!;
    const segments = tabs.map((tab) => byId(`library-tab-${tab.id}`)[0]!);
    const report = segments.map((segment) => {
      const label = segment.findByType("Text" as never);
      return {
        id: segment.props.testID,
        style: flat(segment.props.style),
        label: text(label),
        numberOfLines: label.props.numberOfLines,
        labelStyle: flat(label.props.style),
      };
    });
    console.info(SUITE, "four tabs", JSON.stringify({ row: flat(row.props.style), report }));
    // One row, no scroll view, no wrapping: every tab is a direct child of the one switch, besides its unseen measure.
    expect(row.findAll((n) => typeof n.type === "string" && /scroll/i.test(String(n.type)))).toHaveLength(0);
    expect(flat(row.props.style).flexWrap ?? "nowrap").toBe("nowrap");
    expect(row.findAll((n) => typeof n.type === "string" && n.props.accessibilityRole === "tab")).toHaveLength(4);
    for (const tab of report) {
      // Width = the label's own width (basis auto) plus an equal share of the spare room (grow 1), able to give room back.
      expect(tab.style).toMatchObject({ flexGrow: 1, flexShrink: 1, flexBasis: "auto", minWidth: 0 });
      // One line, at the normal size until measured; never the text-size overrides UX-A11Y-05 rules out.
      expect(tab.numberOfLines).toBe(1);
      expect(tab.labelStyle).toMatchObject({ flexShrink: 1, fontSize: 13 });
    }
    expect(report.map((tab) => tab.label)).toEqual(["Alben", "Interpreten", "Titel", "Genres"]);
    const overrides = tree!.root.findAll((n) =>
      ["allowFontScaling", "maxFontSizeMultiplier", "adjustsFontSizeToFit", "minimumFontScale"].some((prop) => prop in n.props),
    );
    expect(overrides).toHaveLength(0);

    // Measured: the row is 330 wide and the tabs, drawn at the normal size, need 8 + 3 * 3 + 342 = 359 of it, so the
    // labels (4 * 12 of padding and 294 of text) shrink to fit: 330 - 8 - 9 - 48 = 265 of 294, 0.9 of 13 pt (11.7).
    // Android rounds a text size up to a whole pixel: 11.7 pt is 35.1 px here and would be drawn at 36, too wide again.
    const measure = byId("library-tabs-measure")[0]!;
    expect(measure.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(measure.props.pointerEvents).toBe("none");
    const labelWidths = { Alben: 60, Interpreten: 102, Titel: 50, Genres: 82 };
    act(() => {
      row.props.onLayout({ nativeEvent: { layout: { width: 330 } } });
      for (const segment of measure.children as ReactTestInstance[]) {
        const label = segment.findByType("Text" as never);
        const width = labelWidths[text(label) as keyof typeof labelWidths];
        segment.props.onLayout({ nativeEvent: { layout: { width: width + 12 } } });
        label.props.onLayout({ nativeEvent: { layout: { width } } });
      }
    });
    const sizes = tabs.map((tab) => flat(byId(`library-tab-${tab.id}`)[0]!.findByType("Text" as never).props.style).fontSize);
    console.info(SUITE, "measured label sizes", JSON.stringify(sizes));
    for (const size of sizes) {
      expect(Math.ceil((size as number) * 3)).toBe(35);
      expect(size).toBeCloseTo(35 / 3, 1);
    }
    expect(byId("library-tabs").length).toBe(1);
  });

  it("@req PAR-LIB-09[parrot] labels keep their size when they fit and stop shrinking at 11 pt", () => {
    // Fits: 8 + 9 + 4 * 52 = 225 of 300.
    expect(mobileSegmentLabelScale(300, [52, 52, 52, 52], [40, 40, 40, 40])).toBe(1);
    // Far too long (a huge text size): 11 pt, the floor of UX-A11Y-05, then the "…".
    expect(mobileSegmentLabelScale(300, [212, 212, 212, 212], [200, 200, 200, 200])).toBe(MOBILE_SEGMENT_MIN_FONT_SIZE / 13);
    expect(MOBILE_SEGMENT_MIN_FONT_SIZE).toBe(11);
    // Not measured yet: the normal size.
    expect(mobileSegmentLabelScale(0, [52], [40])).toBe(1);
  });
});
