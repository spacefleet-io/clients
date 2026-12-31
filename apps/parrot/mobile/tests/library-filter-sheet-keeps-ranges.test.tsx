/**
 * @test-id PARROT-MOBILE-FILTER-KEEPS-RANGES-001
 * @level unit
 * @bugfix @regression-proof
 * @req PAR-LIB-08[parrot]
 * @req PAR-PL-07[parrot]
 * @why A range set on a computer on a field the phone does not offer (a date field) was dropped as soon as the phone's
 *   Filter sheet was applied, so "Change filters" on a playlist that keeps itself up to date silently widened it.
 * @covers apps/parrot/mobile/src/screens/LibraryFilterSheet.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { ParrotLibraryFilters } from "@space/parrot-core";

vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(styles: T) => styles }, Text: "Text", TextInput: "TextInput", View: "View" }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ i18n: { language: "en" }, t: (key: string) => key }) }));
vi.mock("@space/mobile-shell/library-row", () => ({
  MobileLibraryFilterPicker: "Picker",
  MobileLibraryPills: "Pills",
  MobileLibrarySheet: ({ children, footer }: { children?: React.ReactNode; footer?: React.ReactNode }) => (
    <>
      {children}
      {footer}
    </>
  ),
  MobileLibrarySheetButtons: "Buttons",
  MobileLibrarySheetSection: "Section",
}));
vi.mock("../src/theme", () => ({ colors: {}, spacing: {} }));

import { LibraryFilterSheet, libraryFilterOptions } from "../src/screens/LibraryFilterSheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DEFS = [{ id: "fd-date", name: "First heard", kind: "date" as const, choices: [], position: 0 }];
const FILTERS = { genre: "Rock", ranges: { "f:fd-date": { min: 18_000 }, year: { min: 1990, max: 1999 } } } as unknown as ParrotLibraryFilters;

let tree: ReactTestRenderer;
let applied: ParrotLibraryFilters[] = [];
afterEach(() => {
  act(() => tree.unmount());
  applied = [];
});
const mount = () => {
  const options = libraryFilterOptions("songs", { albums: [], songs: [], genreIndex: null, songFields: DEFS } as unknown as Parameters<typeof libraryFilterOptions>[1], FILTERS);
  console.info("[PARROT-MOBILE-FILTER-KEEPS-RANGES-001] offered ranges", options.rangeFields);
  expect(options.rangeFields).toEqual(["year"]);
  const sheet = (visible: boolean) => (
    <LibraryFilterSheet visible={visible} onClose={() => undefined} title="Filter" testID="sheet" filters={FILTERS} options={options} songFields={DEFS} onApply={(next) => void applied.push(next)} />
  );
  act(() => void (tree = create(sheet(false))));
  act(() => tree.update(sheet(true)));
};
const press = (which: "primary" | "secondary") => act(() => tree.root.find((node) => (node.type as unknown) === "Buttons").props[which].onPress());
const type = (id: string, text: string) => act(() => tree.root.find((node) => (node.type as unknown) === "TextInput" && node.props.testID === id).props.onChangeText(text));

it("changing one range on the phone keeps the range on a field it does not offer", () => {
  mount();
  type("library-range-year-max", "2005");
  press("primary");
  console.info("[PARROT-MOBILE-FILTER-KEEPS-RANGES-001] applied", JSON.stringify(applied));
  expect(applied).toEqual([{ genre: "Rock", ranges: { "f:fd-date": { min: 18_000 }, year: { min: 1990, max: 2005 } } }]);
});

it("emptying an offered range drops that range only", () => {
  mount();
  type("library-range-year-min", "");
  type("library-range-year-max", "");
  press("primary");
  expect(applied).toEqual([{ genre: "Rock", ranges: { "f:fd-date": { min: 18_000 } } }]);
});

it("Reset still clears every filter, the ones the phone does not offer too", () => {
  mount();
  press("secondary");
  press("primary");
  expect(applied).toEqual([{}]);
});
