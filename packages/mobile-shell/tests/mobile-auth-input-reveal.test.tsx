/**
 * @test-id MOBILE-SHELL-AUTH-INPUT-REVEAL-001
 * @level unit
 * @bugfix @regression-proof
 * @why Testers Community (Google Play closed test, relayed by Main 2026-12-03): "The password field during sign-in
 *   lacks a show/hide icon", in Badger and Parrot. Chris approved the fix (2026-12-03). The phone's password fields are
 *   the shared `MobileAuthInput` (sign-in, sign-up, reset, delete account), `MobileInput` (Badger's change password,
 *   reset key) and the erase dialog's field; each gets the one shared eye (`MobilePasswordRevealButton`): it shows the
 *   typed password and hides it again, names what it does to the screen reader in the app's language, and is a 48 dp
 *   icon button. The TV keeps its remote-walked forms unchanged (UX-TV-16): no eye there.
 */
// @req UX-PHONE-14[badger-mobile,parrot]
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ isTV: false, OS: "android" }));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 960, height: 540 }),
  Platform: platform,
  Modal: "Modal",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles },
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("../src/components/mobile-button-face", () => ({ MobileButtonFace: "MobileButtonFace" }));
vi.mock("../src/components/mobile-render-boundary", () => ({
  MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: "AnimatedView" },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: () => ({}),
  withSpring: () => 0,
}));
vi.mock("lucide-react-native", () => ({ Eye: "Eye", EyeOff: "EyeOff" }));
vi.mock("../src/theme", () => ({
  useMobileShellTheme: () => ({ colors: { accent: "#f4a261", text: "#fff", textDim: "#64768f", textMuted: "#999", controlBorder: "#333", surfaceRaised: "#222" } }),
}));
vi.mock("../src/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { MobileAuthInput } from "../src/components/mobile-auth-form";
import { MobileEraseLibraryDialog } from "../src/components/mobile-erase-library-dialog";
import { MobileInput } from "../src/components/mobile-input";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SUITE = "[MOBILE-SHELL-AUTH-INPUT-REVEAL-001]";
let tree: ReactTestRenderer | null = null;

const mount = (props: Partial<React.ComponentProps<typeof MobileAuthInput>>) => {
  act(() => {
    tree = create(<MobileAuthInput value="hunter2" onChangeText={() => undefined} placeholder="Password" testID="signin-password" {...props} />);
  });
  return tree!;
};
const host = (root: ReactTestRenderer, testID: string) =>
  root.root.findAll((n: ReactTestInstance) => n.props.testID === testID && typeof n.type === "string");
const input = (root: ReactTestRenderer) => root.root.findAll((n: ReactTestInstance) => (n.type as unknown) === "TextInput")[0]!;
const icons = (root: ReactTestRenderer) =>
  root.root.findAll((n: ReactTestInstance) => (n.type as unknown) === "Eye" || (n.type as unknown) === "EyeOff").map((n) => n.type as unknown as string);

afterEach(() => {
  platform.isTV = false;
  act(() => tree?.unmount());
  tree = null;
});

describe("MobileAuthInput show/hide password (MOBILE-SHELL-AUTH-INPUT-REVEAL-001)", () => {
  it("a password field has an eye button that shows the password, then hides it again", () => {
    const root = mount({ secureTextEntry: true });
    const toggles = host(root, "signin-password-toggle");
    console.info(SUITE, "start", JSON.stringify({ toggles: toggles.length, secure: input(root).props.secureTextEntry, label: toggles[0]?.props.accessibilityLabel ?? null, icons: icons(root) }));
    expect(toggles).toHaveLength(1);
    expect(input(root).props.secureTextEntry).toBe(true);
    expect(toggles[0]!.props.accessibilityRole).toBe("button");
    expect(toggles[0]!.props.accessibilityLabel).toBe("login.showPassword");
    expect(icons(root)).toEqual(["Eye"]);

    act(() => host(root, "signin-password-toggle")[0]!.props.onPress());
    const shown = host(root, "signin-password-toggle")[0]!;
    console.info(SUITE, "after first press", JSON.stringify({ secure: input(root).props.secureTextEntry, label: shown.props.accessibilityLabel, icons: icons(root) }));
    expect(input(root).props.secureTextEntry).toBe(false);
    expect(shown.props.accessibilityLabel).toBe("login.hidePassword");
    expect(icons(root)).toEqual(["EyeOff"]);
    // The typed value is untouched: only its masking changes.
    expect(input(root).props.value).toBe("hunter2");

    act(() => host(root, "signin-password-toggle")[0]!.props.onPress());
    console.info(SUITE, "after second press", JSON.stringify({ secure: input(root).props.secureTextEntry, icons: icons(root) }));
    expect(input(root).props.secureTextEntry).toBe(true);
    expect(host(root, "signin-password-toggle")[0]!.props.accessibilityLabel).toBe("login.showPassword");
  });

  it("the eye is a 48 dp touch target (UX-PHONE-13)", () => {
    const root = mount({ secureTextEntry: true });
    const toggle = host(root, "signin-password-toggle")[0]!;
    const style = [toggle.props.style({ pressed: false })].flat(3).filter(Boolean).reduce((all: Record<string, unknown>, s: Record<string, unknown>) => ({ ...all, ...s }), {});
    console.info(SUITE, "toggle style", JSON.stringify(style));
    expect(style.width).toBe(48);
    expect(style.height).toBe(48);
  });

  it("an email field has no eye", () => {
    const root = mount({ secureTextEntry: undefined, testID: "signin-email" });
    console.info(SUITE, "email", JSON.stringify({ toggles: host(root, "signin-email-toggle").length, icons: icons(root) }));
    expect(host(root, "signin-email-toggle")).toHaveLength(0);
    expect(icons(root)).toEqual([]);
  });

  // @req UX-TV-16[badger-tv]
  it("TV: no eye, so the remote still walks email, password, Sign in (UX-TV-16)", () => {
    platform.isTV = true;
    const root = mount({ secureTextEntry: true });
    console.info(SUITE, "tv", JSON.stringify({ toggles: host(root, "signin-password-toggle").length, secure: input(root).props.secureTextEntry }));
    expect(host(root, "signin-password-toggle")).toHaveLength(0);
    expect(input(root).props.secureTextEntry).toBe(true);
  });
});

const byLabel = (root: ReactTestRenderer, label: string) =>
  root.root.findAll((n: ReactTestInstance) => n.props.accessibilityLabel === label && typeof n.type === "string");

describe("The other phone password fields have the same eye (MOBILE-SHELL-AUTH-INPUT-REVEAL-001)", () => {
  it("MobileInput (Badger's change password and reset key): the eye shows, then hides the password", () => {
    act(() => {
      tree = create(<MobileInput label="Password" value="hunter2" onChangeText={() => undefined} secureTextEntry />);
    });
    const root = tree!;
    console.info(SUITE, "MobileInput start", JSON.stringify({ secure: input(root).props.secureTextEntry, icons: icons(root) }));
    expect(input(root).props.secureTextEntry).toBe(true);
    act(() => byLabel(root, "login.showPassword")[0]!.props.onPress());
    console.info(SUITE, "MobileInput shown", JSON.stringify({ secure: input(root).props.secureTextEntry, icons: icons(root) }));
    expect(input(root).props.secureTextEntry).toBe(false);
    expect(icons(root)).toEqual(["EyeOff"]);
    act(() => byLabel(root, "login.hidePassword")[0]!.props.onPress());
    expect(input(root).props.secureTextEntry).toBe(true);
  });

  it("MobileInput: a plain text field has no eye, nor a TV password field (UX-TV-16)", () => {
    act(() => {
      tree = create(<MobileInput label="Name" value="Chris" onChangeText={() => undefined} />);
    });
    expect(icons(tree!)).toEqual([]);
    act(() => tree?.unmount());
    platform.isTV = true;
    act(() => {
      tree = create(<MobileInput label="Password" value="x" onChangeText={() => undefined} secureTextEntry />);
    });
    console.info(SUITE, "MobileInput tv", JSON.stringify({ icons: icons(tree!), secure: input(tree!).props.secureTextEntry }));
    expect(icons(tree!)).toEqual([]);
    expect(input(tree!).props.secureTextEntry).toBe(true);
  });

  it("the erase dialog's password: the eye shows it, and the dialog opens hidden again", () => {
    const dialog = (visible: boolean) => <MobileEraseLibraryDialog visible={visible} onCancel={() => undefined} onConfirm={async () => undefined} />;
    act(() => {
      tree = create(dialog(true));
    });
    const field = () => host(tree!, "erase-library-password")[0]!;
    expect(field().props.secureTextEntry).toBe(true);
    act(() => host(tree!, "erase-library-password-toggle")[0]!.props.onPress());
    console.info(SUITE, "erase shown", JSON.stringify({ secure: field().props.secureTextEntry, icons: icons(tree!) }));
    expect(field().props.secureTextEntry).toBe(false);
    act(() => tree!.update(dialog(false)));
    act(() => tree!.update(dialog(true)));
    console.info(SUITE, "erase reopened", JSON.stringify({ secure: field().props.secureTextEntry }));
    expect(field().props.secureTextEntry).toBe(true);
  });

  // @req UX-TV-16[badger-tv]
  it("the erase dialog on TV: no eye", () => {
    platform.isTV = true;
    act(() => {
      tree = create(<MobileEraseLibraryDialog visible onCancel={() => undefined} onConfirm={async () => undefined} />);
    });
    expect(host(tree!, "erase-library-password-toggle")).toHaveLength(0);
    expect(host(tree!, "erase-library-password")[0]!.props.secureTextEntry).toBe(true);
  });
});
