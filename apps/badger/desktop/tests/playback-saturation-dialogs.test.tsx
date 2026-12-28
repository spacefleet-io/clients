// @vitest-environment jsdom
/**
 * @req STOR-BW-07
 * @req STOR-BW-08
 * @req STOR-BW-10
 *
 * The plain dialogs of a saturated silo (EN + FR): "too much traffic" when it refuses a new playback, "playback stopped"
 * when it stops the one in progress. Each offers "Upgrade plan" and "Close"; nothing resumes by itself, the dialog only
 * closes when the user closes it. Wording never blames a time of day. They stand in for the upgrade window (`offer`) when
 * it cannot be shown.
 */
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import PlaybackSaturationDialogs from "../src/renderer/src/components/PlaybackSaturationDialogs";
import { askTrafficOffer } from "../src/renderer/src/lib/trafficOffer";
import en from "../src/renderer/src/i18n/en.json";
import fr from "../src/renderer/src/i18n/fr.json";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Props = React.ComponentProps<typeof PlaybackSaturationDialogs>;
const noOffer: Props["offer"] = async () => false;

describe("saturated silo dialogs (STOR-BW-07, STOR-BW-08)", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  const mount = async (lng: "en" | "fr", props: Props) => {
    const i18n = createInstance();
    await i18n.init({
      lng,
      fallbackLng: "en",
      resources: { en: { translation: en }, fr: { translation: fr } },
      interpolation: { escapeValue: false },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const render = async (next: Props) => {
      await act(async () => {
        root?.render(
          <I18nextProvider i18n={i18n}>
            <PlaybackSaturationDialogs {...next} />
          </I18nextProvider>,
        );
        await Promise.resolve();
      });
    };
    await render(props);
    return render;
  };

  const dialog = () => document.body.querySelector('[role="dialog"]');
  const button = (label: string) =>
    [...document.body.querySelectorAll("button")].find((b) => b.textContent === label) ?? null;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
  });

  it("shows nothing until something happens", async () => {
    await mount("en", { refusals: 0, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    expect(dialog()).toBeNull();
  });

  it("does not open for events that were already counted when it mounted", async () => {
    await mount("en", { refusals: 4, stops: 2, offer: noOffer, onUpgrade: vi.fn() });
    expect(dialog()).toBeNull();
  });

  it("opens the refusal dialog when a new playback is refused, with Upgrade plan and Close", async () => {
    const render = await mount("en", { refusals: 0, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    await render({ refusals: 1, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    expect(dialog()?.textContent).toContain("Too much traffic right now");
    expect(dialog()?.textContent).toContain("Paid plans keep priority during busy periods.");
    expect(button("Upgrade plan")).not.toBeNull();
    expect(button("Close")).not.toBeNull();
    expect(dialog()?.textContent?.toLowerCase()).not.toContain("evening");
  });

  it("opens the stopped dialog when the silo stops the playback in progress, and says nothing resumes by itself", async () => {
    const render = await mount("en", { refusals: 0, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    await render({ refusals: 0, stops: 1, offer: noOffer, onUpgrade: vi.fn() });
    expect(dialog()?.textContent).toContain("Playback stopped: high traffic");
    expect(dialog()?.textContent).not.toContain("resume");
  });

  it("stays open until the user closes it, then opens again on the next refusal", async () => {
    const render = await mount("en", { refusals: 0, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    await render({ refusals: 1, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    await render({ refusals: 1, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    expect(dialog()).not.toBeNull();
    await act(async () => button("Close")?.click());
    expect(dialog()).toBeNull();
    await render({ refusals: 2, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    expect(dialog()).not.toBeNull();
  });

  it("sends the user to the plans on Upgrade plan and closes", async () => {
    const onUpgrade = vi.fn();
    const render = await mount("en", { refusals: 0, stops: 0, offer: noOffer, onUpgrade });
    await render({ refusals: 0, stops: 1, offer: noOffer, onUpgrade });
    await act(async () => button("Upgrade plan")?.click());
    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("gives way to the upgrade window when there is a plan to offer", async () => {
    const offer = vi.fn(async () => true);
    const render = await mount("en", { refusals: 0, stops: 0, offer, onUpgrade: vi.fn() });
    await render({ refusals: 1, stops: 0, offer, onUpgrade: vi.fn() });
    expect(offer.mock.calls).toEqual([["refused"]]);
    expect(dialog()).toBeNull();
  });

  it("asks for the offer from the lower quality's notice, and names Scale when it cannot be shown", async () => {
    const offer = vi.fn(async () => false);
    await mount("en", { refusals: 0, stops: 0, offer, onUpgrade: vi.fn() });
    await act(async () => askTrafficOffer("480p"));
    expect(button("Upgrade plan")).not.toBeNull();
    await act(async () => askTrafficOffer("1080p"));
    expect(offer.mock.calls).toEqual([["slowed480p"], ["slowed1080p"]]);
    expect(button("Upgrade to Scale")).not.toBeNull();
  });

  it("speaks French and never mentions the soir", async () => {
    const render = await mount("fr", { refusals: 0, stops: 0, offer: noOffer, onUpgrade: vi.fn() });
    await render({ refusals: 0, stops: 1, offer: noOffer, onUpgrade: vi.fn() });
    expect(dialog()?.textContent).toContain("Lecture arrêtée\u202f: trafic élevé");
    expect(dialog()?.textContent?.toLowerCase()).not.toContain("soir");
    expect(button("Passer à une offre payante")).not.toBeNull();
    expect(button("Fermer")).not.toBeNull();
  });

  it("carries the quality cap toast wording in both languages", () => {
    expect(en.player.capToast480p).toBe("Too much traffic right now: playing at up to 480p.");
    expect(fr.player.capToast480p).toBe("Trop de trafic en ce moment\u202f: lecture en 480p maximum.");
    expect(en.player.capToast1080p).toBe("High traffic: your plan plays at up to 1080p right now.");
    expect(fr.player.capToast1080p).toBe("Trafic élevé\u202f: votre offre lit en 1080p maximum pour le moment.");
    // INGS-QUAL-06: a video with no version low enough.
    expect(en.player.trafficStutterToast).toBe("High traffic right now: this video may stutter.");
    expect(fr.player.trafficStutterToast).toBe("Trafic élevé\u202f: cette vidéo peut saccader en ce moment.");
  });
});
