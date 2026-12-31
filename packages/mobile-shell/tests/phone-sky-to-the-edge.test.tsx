/**
 * @test-id MOBILE-SHELL-SKY-TO-THE-EDGE-001
 * @level unit
 * @bugfix #9014
 * @regression-proof
 * @req UX-SKY-04[parrot,dodo]
 * @why Dodo and Parrot padded their whole window by the home bar's height, so on every page the sky ended in a straight
 *   line above a flat strip. The window is now full height and each pushed page leaves that room under its own content.
 *   The look itself is tried on the emulator and the simulators.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(styles: T) => styles }, View: "View" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 59, left: 0, right: 0, bottom: 34 }) }));
vi.mock("lucide-react-native", () => ({ ArrowLeft: "ArrowLeft" }));
vi.mock("../src/components", () => ({ MobileIconButton: "MobileIconButton", MOBILE_ICON_BUTTON_SIZE: 48 }));
vi.mock("../src/theme", () => ({ useMobileShellTheme: () => ({ colors: { text: "#fff" } }) }));

import { usePageBottom } from "../src/phone-app/page-back";

const APPS = join(__dirname, "../../../apps");
/** The pages pushed over the tabs, which have no tab bar to keep their end clear of the home bar. */
const PAGES = {
  dodo: ["AddBooks", "Book", "DeleteAccount", "PairDevice", "Reader", "Series"],
  parrot: ["AddMusic", "Album", "DeleteAccount", "Genre", "PairDevice", "Playlist"],
};

describe("MOBILE-SHELL-SKY-TO-THE-EDGE-001 the sky reaches the bottom of the screen", () => {
  it.each(Object.entries(PAGES))("%s: nothing around the sky pads it, and every pushed page keeps its end clear", (app, pages) => {
    const root = readFileSync(join(APPS, app, "mobile/App.tsx"), "utf8");
    const beforeSky = root.slice(root.indexOf("<SafeAreaProvider>"), root.indexOf("<MobileSkyLayer>"));
    expect(beforeSky).toContain("<StatusBar");
    expect(beforeSky).not.toContain("<SafeAreaView");
    for (const page of pages) {
      expect(readFileSync(join(APPS, app, `mobile/src/screens/${page}Screen.tsx`), "utf8"), page).toMatch(/usePageBottom\(\)/);
    }
  });

  it("leaves the height of the home bar", () => {
    expect(usePageBottom()).toBe(34);
  });
});
