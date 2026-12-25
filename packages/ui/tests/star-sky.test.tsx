// @vitest-environment jsdom
// @req UX-SKY-02
/** @level unit: the website's twinkling stars keep short numbers, since every prerendered page carries all 150. */
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import StarSky from "../src/star-sky";

it("writes the website's 150 stars with at most two decimals", () => {
  const { container } = render(<StarSky twinkle />);
  const styles = [...container.querySelectorAll(".sf-sky-star")].map((star) => star.getAttribute("style") ?? "");
  console.log("[sky] first star", styles[0]);
  expect(styles).toHaveLength(150);
  expect(styles.filter((style) => /\.\d{3,}/.test(style))).toEqual([]);
  expect(new Set(styles).size).toBeGreaterThan(140);
});
