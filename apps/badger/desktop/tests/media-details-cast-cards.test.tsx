// @vitest-environment jsdom
/**
 * @test-id DESKTOP-DETAILS-CAST-CARDS-001
 * @level component
 * @why Chris 2026-12-25: someone with several roles showed once per role in the cast. The details page shows each
 *      person once, with all their roles under the photo.
 * @req LIB-CAST-03[badger-desktop]
 * @covers apps/badger/desktop/src/renderer/src/components/MediaDetailsCastCards.tsx
 */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MediaDetailsCastCards } from "../src/renderer/src/components/MediaDetailsCastCards";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: { count: number }) => (values ? `${key} ${values.count}` : key) }) }));
vi.mock("@/components/MediaImage", () => ({ default: ({ path }: { path: string }) => <img src={path} /> }));

const credit = (id: string, personId: string, name: string, role: string | null) => ({ id, personId, catalogId: null, name, role, profilePath: null });

it("shows a person once with every role, and a namesake as someone else", () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <MediaDetailsCastCards
        cast={[
          credit("c1", "p1", "Brigitte Helm", "Maria"),
          credit("c2", "p2", "Alfred Abel", "Joh Fredersen"),
          credit("c3", "p1", "Brigitte Helm", "The Robot"),
          credit("c4", "p3", "Alfred Abel", "Guard"),
        ]}
      />
    )
  );
  // jsdom lays out one card per line, so two people show until the list is opened.
  const toggle = container.querySelector<HTMLButtonElement>('[data-testid="media-detail-cast-toggle"]')!;
  expect(toggle.textContent).toContain("library.castShowAll 3");
  act(() => toggle.click());
  const cards = [...container.querySelectorAll("[data-cast-card]")].map((card) => [...card.querySelectorAll(".truncate")].map((line) => line.textContent));
  console.info("[DESKTOP-DETAILS-CAST-CARDS-001] cards", JSON.stringify(cards));
  expect(cards).toEqual([
    ["Brigitte Helm", "Maria", "The Robot"],
    ["Alfred Abel", "Joh Fredersen"],
    ["Alfred Abel", "Guard"],
  ]);
  act(() => root.unmount());
  container.remove();
});
