/**
 * @test-id MOBILE-SHELL-COVER-PICTURE-001
 * @level unit
 * @req DODO-LIB-05[dodo]
 * @why Filling the 2:3 frame cut letters off the title of a third of the real book covers, and the edges off every square
 *   one. The picture's own size, known once it has loaded, decides; until then nothing cut may be seen.
 * @covers packages/mobile-shell/src/phone-app/cover-picture.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Animated: { Value: class { constructor(public value: number) {} }, Image: "AnimatedImage", timing: () => ({ start: () => undefined }) },
  StyleSheet: { absoluteFill: { fills: true } },
}));

import { FadeInCover } from "../src/phone-app/cover-picture";

type Style = { fills?: true; left?: string; top?: string; width?: string; height?: string };

const mounted = (frame?: { width: number; height: number }) => {
  let page!: ReactTestRenderer;
  act(() => void (page = create(<FadeInCover uri="file:///cover.jpg" fade={false} frame={frame} onError={() => undefined} />)));
  const image = () => page.root.findByType("AnimatedImage" as never).props;
  return {
    load: (width: number, height: number) => act(() => image().onLoad({ nativeEvent: { source: { uri: "file:///cover.jpg", width, height } } })),
    style: () => image().style[0] as Style,
    opacity: () => image().style[1].opacity as number | { value: number },
  };
};

const placed = (width: number, height: number, frame = { width: 200, height: 300 }) => {
  const cover = mounted(frame);
  cover.load(width, height);
  return cover.style();
};

it("fills the frame with a picture that loses next to nothing by it", () => {
  expect(placed(1000, 1500)).toEqual({ fills: true });
  expect(placed(1000, 1560)).toEqual({ fills: true });
});

it("stands a square, a wide and a tall picture whole in the middle", () => {
  expect(placed(500, 500)).toMatchObject({ left: "0%", width: "100%" });
  expect(Number.parseFloat(placed(500, 500).height!)).toBeCloseTo(66.67, 1);
  expect(Number.parseFloat(placed(500, 500).top!)).toBeCloseTo(16.67, 1);
  expect(placed(800, 1500)).toEqual({ position: "absolute", left: "10%", top: "0%", width: "80%", height: "100%" });
  expect(placed(1000, 1500, { width: 300, height: 300 })).toMatchObject({ top: "0%", height: "100%" });
});

it("shows nothing until the picture's size is known, unless it always fills", () => {
  const cover = mounted({ width: 200, height: 300 });
  expect(cover.opacity()).toBe(0);
  cover.load(500, 500);
  expect(cover.opacity()).toMatchObject({ value: 1 });
  expect(mounted().opacity()).toMatchObject({ value: 1 });
});
