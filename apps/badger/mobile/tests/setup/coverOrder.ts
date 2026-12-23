/**
 * What the phone's and the TV's cover order tests share (UX-WAIT-07): Home's rails drawn with the real cards, covers,
 * `assets.ts`, decrypted cache and queue. Only the edges are fakes: the file system, the user's storage (each download
 * stays open until the test ends it), the decryption, and the positions on screen.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { MediaRow } from "@space/shared/libraryTypes";

export const RAILS = 3;
/** Enough that the rails hold more covers than download at once, and that a rail's last ones wait their turn. */
export const PER_RAIL = 40;
/** Cards a rail shows without scrolling, in the 960x540 window of the `react-native` stand-in. */
export const VISIBLE = 6;
const CARD = { width: 150, height: 120, step: 160, rail: 170 };

const files = new Map<string, string>();
const open: Array<() => void> = [];
export const edge = { requested: [] as string[], open, held: true };

/** A device with nothing on its disk and no download running. */
export const resetEdge = () => {
  files.clear();
  open.length = 0;
  edge.requested.length = 0;
  edge.held = true;
};

export const fsMock = {
  default: {
    CachesDirectoryPath: "/phone-cache",
    exists: async (path: string) => files.has(path) || [...files.keys()].some((file) => file.startsWith(`${path}/`)),
    mkdir: async () => undefined,
    writeFile: async (path: string, base64: string) => void files.set(path, base64),
    readFile: async (path: string) => files.get(path) ?? "",
    readDir: async (dir: string) =>
      [...files].filter(([path]) => path.startsWith(`${dir}/`)).map(([path, data]) => ({ path, size: data.length, isFile: () => true, mtime: new Date(0) })),
    unlink: async (path: string) => void files.delete(path),
    touch: async () => undefined,
    moveFile: async (from: string, to: string) => {
      files.set(to, files.get(from) ?? "");
      files.delete(from);
    },
  },
};

export const quickCryptoMock = async () => {
  const nodeCrypto = await import("node:crypto");
  return { default: { createHash: (algo: string) => nodeCrypto.createHash(algo), randomUUID: () => nodeCrypto.randomUUID() } };
};

export const downloadStorageObjectViaTunnel = (_token: string, objectKey: string) => {
  const stored = new TextEncoder().encode("enc:picture");
  if (!edge.held) return Promise.resolve(stored);
  edge.requested.push(objectKey);
  return new Promise<Uint8Array>((resolve) => open.push(() => resolve(stored)));
};

export const cryptoMock = { decryptBase64ToBytes: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) };

/** The list stand-in: every item drawn, as the list does once its window has grown. */
export const FlatList = ({ data, renderItem, keyExtractor }: {
  data: readonly unknown[];
  renderItem: (info: { item: unknown; index: number }) => React.ReactNode;
  keyExtractor: (item: unknown, index: number) => string;
}) => data.map((item, index) => React.createElement(React.Fragment, { key: keyExtractor(item, index) }, renderItem({ item, index })));

export const keyOf = (rail: number, column: number) => `assets/r${rail}-c${column}.txt`;
export const refOf = (rail: number, column: number) => `asset:image/jpeg::${keyOf(rail, column)}`;
export const railItems = (rail: number) =>
  Array.from({ length: PER_RAIL }, (_, column) => ({
    id: `r${rail}-c${column}`,
    title: `Title ${rail} ${column}`,
    year: "2001",
    type: "movie",
    posterPath: refOf(rail, column),
    progressPct: 0,
  })) as unknown as MediaRow[];

/** Every cover in the order the user sees them: each rail's visible ones, top rail first, then the hidden ones. */
export const screenOrder = () => {
  const columns = (from: number, to: number) =>
    Array.from({ length: RAILS }, (_, rail) => Array.from({ length: to - from }, (_unused, index) => keyOf(rail, from + index))).flat();
  return [...columns(0, VISIBLE), ...columns(VISIBLE, PER_RAIL)];
};

const turns = async (count: number) => {
  for (let i = 0; i < count; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

/** Ends every download, those it lets start included. */
export const finishAll = async () => {
  while (open.length > 0) {
    open.shift()?.();
    await turns(3);
  }
};

/** Draws the rails; `scrolled[rail]` is how many cards a rail is scrolled by, read live. */
export const showRails = async (rails: React.ReactElement, scrolled: number[]): Promise<ReactTestRenderer> => {
  edge.requested.length = 0;
  let covers = 0;
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(rails, {
      // Refs attach in drawing order, so the nth cover is the nth card of the rails laid end to end.
      createNodeMock: (element) => {
        if ((element.props as { testID?: string }).testID !== "artwork-image") return {};
        const rail = Math.floor(covers / PER_RAIL);
        const column = covers % PER_RAIL;
        covers += 1;
        return {
          getBoundingClientRect: () => ({
            left: (column - (scrolled[rail] ?? 0)) * CARD.step,
            top: rail * CARD.rail,
            width: CARD.width,
            height: CARD.height,
          }),
        };
      },
    });
  });
  await turns(10);
  return tree;
};

/** The pictures drawn, by the address the image view was given. The renderer hands the fragment around the rails null props. */
export const shownPictures = (tree: ReactTestRenderer) =>
  tree.root
    .findAll((node) => typeof (node.props as { source?: { uri?: unknown } } | null)?.source?.uri === "string")
    .map((node) => (node.props.source as { uri: string }).uri);

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
