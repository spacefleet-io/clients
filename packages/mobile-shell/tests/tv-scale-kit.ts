/**
 * Compares what a TV component draws in Android TV's window (960x540) and in Apple TV's (1920x1080 points for the same
 * screen): the second has to be the first with every length doubled (UX-TV-13). Shared by this package's tests and the
 * phone and TV apps'.
 */
import type { ReactTestRenderer, ReactTestRendererJSON } from "react-test-renderer";
import { scaleStyle } from "@space/shared/uiScale";

export const ANDROID_TV_WINDOW = { width: 960, height: 540 };
export const APPLE_TV_WINDOW = { width: 1920, height: 1080 };

/** Lengths given as props instead of styles: icons and drawings. */
const SIZE_PROPS = ["size", "width", "height"] as const;
export type Drawn = { type: string; style: Record<string, unknown>; sizes: Record<string, unknown>; children: Array<Drawn | string> };

const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style && typeof style === "object" ? (style as Record<string, unknown>) : {};

const drawn = (node: ReactTestRendererJSON | string): Drawn | string => {
  if (typeof node === "string") return node;
  const { style, contentContainerStyle, ...props } = node.props as Record<string, unknown>;
  // A Pressable's style may depend on its state: read it focused, so a focus ring counts too.
  const resolved = flatten(typeof style === "function" ? (style as (state: object) => unknown)({ pressed: false, focused: true }) : style);
  return {
    type: node.type,
    style: { ...resolved, ...(contentContainerStyle ? { content: flatten(contentContainerStyle) } : {}) },
    sizes: Object.fromEntries(SIZE_PROPS.filter((key) => key in props).map((key) => [key, props[key]])),
    children: (node.children ?? []).map(drawn),
  };
};

const twice = (node: Drawn | string): Drawn | string =>
  typeof node === "string"
    ? node
    : {
        ...node,
        style: scaleStyle(node.style, 2),
        sizes: Object.fromEntries(Object.entries(node.sizes).map(([key, value]) => [key, typeof value === "number" ? value * 2 : value])),
        children: node.children.map(twice),
      };

/** The renderer's tree: type, flat style, size props, children. Throws when the component drew nothing. */
export const drawnTree = (renderer: ReactTestRenderer): Array<Drawn | string> => {
  const json = renderer.toJSON();
  if (json === null) throw new Error("nothing drawn");
  return (Array.isArray(json) ? json : [json]).map(drawn);
};

/** The same tree with every length doubled. */
export const twiceTree = (tree: Array<Drawn | string>): Array<Drawn | string> => tree.map(twice);

/** Texts with no font size take the system's 14, which no scale reaches. */
export const unsizedTexts = (tree: Array<Drawn | string>, inSizedText = false): string[] =>
  tree.flatMap((node) => {
    if (typeof node === "string") return [];
    const sized = inSizedText || (node.type === "Text" && typeof node.style.fontSize === "number");
    return [...(node.type === "Text" && !sized ? [JSON.stringify(node.children)] : []), ...unsizedTexts(node.children, sized)];
  });

/** How many numbers the tree's styles and size props hold: a comparison of none proves nothing. */
export const countLengths = (tree: Array<Drawn | string>): number =>
  tree.reduce<number>(
    (sum, node) =>
      typeof node === "string"
        ? sum
        : sum + Object.values({ ...node.style, ...node.sizes }).filter((value) => typeof value === "number").length + countLengths(node.children),
    0,
  );
