/**
 * @test-id PARROT-MOBILE-EMPTY-ADD-001
 * @level unit
 * @req PAR-EMPTY-01[parrot]
 * @why The phone adds music itself (PAR-UP-17), so its empty library offers that, and no longer sends the user to a
 *   computer.
 */
import { createElement } from "react";
import { act, create } from "react-test-renderer";
import { expect, it, vi } from "vitest";

const navigated = vi.hoisted(() => [] as string[]);
vi.mock("react-native", () => ({ ScrollView: "ScrollView", StyleSheet: { create: <T,>(styles: T) => styles } }));
vi.mock("lucide-react-native", () => ({ Plus: "Icon:Plus" }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: (route: string) => void navigated.push(route) }) }));
vi.mock("@space/mobile-shell/components", () => ({ MobileEmptyLibrary: ({ actions }: { actions: React.ReactNode }) => actions, MobileEmptyLibraryAction: "Action" }));
vi.mock("@space/mobile-shell/pull-to-refresh", () => ({ useAppRefreshScroll: () => ({}) }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../src/brand", () => ({ PARROT_MASCOT: 9 }));
vi.mock("../src/theme", () => ({ colors: {}, spacing: {} }));

import { EmptyLibrary } from "../src/screens/EmptyLibrary";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("the empty library's one button opens the add-music page", () => {
  let tree!: ReturnType<typeof create>;
  act(() => void (tree = create(createElement(EmptyLibrary))));
  const actions = tree.root.findAll((node) => String(node.type) === "Action");
  expect(actions.map((action) => action.props.label)).toEqual(["shell.addMusic.label"]);
  act(() => actions[0]!.props.onPress());
  expect(navigated).toEqual(["AddMusic"]);
});
