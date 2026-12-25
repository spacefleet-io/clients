/**
 * @test-id DETAILS-CAST-001
 * @level component
 * @why Chris 2026-12-25: someone with several roles showed once per role in the cast. The phone's rail shows each
 *   person once, all their roles under the name.
 * @req LIB-CAST-03[badger-mobile]
 */
import { createElement } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { DetailsCastCards } from "../src/components/DetailsCastCards";

vi.mock("../src/components/MediaArtwork", () => ({ MediaArtwork: () => null }));

const textsOf = (node: ReactTestInstance): string[] =>
  node.children.flatMap((child) => (typeof child === "string" ? [child] : textsOf(child)));

const cardsOf = async (cast: Parameters<typeof DetailsCastCards.type>[0]["cast"]) => {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(createElement(DetailsCastCards, { cast }));
  });
  const cards = renderer!.root
    .findAll((node) => typeof node.type === "string" && String(node.props.testID ?? "").startsWith("details-person-"))
    .map(textsOf);
  console.info("[DETAILS-CAST-001] cards", JSON.stringify(cards));
  return cards;
};

const credit = (id: string, personId: string, name: string, role: string | null) => ({ id, personId, catalogId: null, name, role, profilePath: null });

describe("phone cast rail (DETAILS-CAST-001)", () => {
  it("shows a person once with every role under the name", async () => {
    expect(
      await cardsOf([
        credit("c1", "p1", "Brigitte Helm", "Maria"),
        credit("c2", "p2", "Alfred Abel", null),
        credit("c3", "p1", "Brigitte Helm", "The Robot"),
      ])
    ).toEqual([["Brigitte Helm", "Maria", "The Robot"], ["Alfred Abel"]]);
  });

  it("counts people, not roles, toward the sixteen shown", async () => {
    const roles = Array.from({ length: 16 }, (_, i) => credit(`r${i}`, "p1", "Brigitte Helm", `Role ${i}`));
    const cards = await cardsOf([...roles, credit("c2", "p2", "Alfred Abel", "Joh")]);
    expect(cards.map((card) => card[0])).toEqual(["Brigitte Helm", "Alfred Abel"]);
  });
});
