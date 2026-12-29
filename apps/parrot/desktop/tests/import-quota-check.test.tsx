// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-IMPORT-QUOTA-CHECK-001
 * @level integration (real check, real upgrade window, shared verdict; `window.parrot` mocked)
 * @why Chris 2026-12-27: the upgrade window opens as soon as songs are dropped, before the import's review. A check
 *   that cannot answer must never keep the review from opening: the one at the confirm still holds the import.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { ParrotImportQuotaFigures } from "@space/parrot-ingest/review";
import ImportQuotaCheck from "../src/renderer/src/ImportQuotaCheck";
import type { BillingResult } from "@space/desktop-shell/plan-types";
import type { ParrotImportScan, ParrotScanEntry } from "../src/shared/ipc";

const SUITE = "[parrot-import-quota-check]";

/** 2.44 MB each: 1 MB of file and a 3 min light copy (64 kbps: 1.44 MB). */
const entry = (file: string, album: string, number: number): ParrotScanEntry => ({
  file,
  size: 1_000_000,
  artist: "Linnet Park",
  album,
  title: `Song ${number}`,
  disc: 1,
  number,
  durationMs: 180_000,
});
/** 7.32 MB in all: Hollow Signal (2 songs) and Meltway (1 song). */
const ENTRIES = [entry("/music/hs/1.flac", "Hollow Signal", 1), entry("/music/hs/2.flac", "Hollow Signal", 2), entry("/music/mw/1.flac", "Meltway", 1)];
const scanOf = (entries: ParrotScanEntry[]): ParrotImportScan => ({
  folders: ["/music"],
  entries,
  albums: 2,
  artists: 1,
  totalBytes: 3_000_000,
  unreadable: [],
  lyrics: [],
});
const figures = (limitBytes: number): BillingResult<ParrotImportQuotaFigures> => ({
  ok: true,
  value: {
    storage: {
      plan: "free",
      storageAddonCount: 0,
      limitBytes,
      usedBytes: 0,
      reservedBytes: 0,
      usageRatio: 0,
      warningLevel: "ok",
      apps: [],
      lastReconciledAt: null,
    },
    pendingLocalBytes: 0,
    billingPeriod: "monthly",
  },
});

describe("Parrot desktop: the storage check before the import's review (PAR-QUOTA-01)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let importQuotaFigures: Mock;
  let onCancel: Mock;

  const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (id: string) => {
    const element = byTestId(id);
    expect(element, id).toBeTruthy();
    await act(async () => element!.click());
    await settle();
  };
  /** What the review was opened with; null while it is not open. */
  const review = () => {
    const shown = byTestId("review");
    return shown ? { leftOut: JSON.parse(shown.dataset.leftOut!) as string[], answered: shown.dataset.answered === "true" } : null;
  };
  const show = async (answer: () => Promise<BillingResult<ParrotImportQuotaFigures>>, entries = ENTRIES) => {
    importQuotaFigures = vi.fn(answer);
    onCancel = vi.fn();
    Object.defineProperty(window, "parrot", {
      configurable: true,
      value: {
        importQuotaFigures,
        getBillingStatus: vi.fn(async () => ({
          ok: true,
          value: { provider: "standin", checkoutAllowed: false, checkoutBlockedReason: "billing_provider_standin", subscription: null },
        })),
        updateSubscription: vi.fn(async () => ({ ok: true, value: { outcome: "applied" } })),
        getCheckoutQuote: vi.fn(),
        startCheckout: vi.fn(),
        completePayment: vi.fn(),
        onPaymentReturn: vi.fn(() => () => undefined),
      },
    });
    await act(async () =>
      root.render(
        <ImportQuotaCheck language="en" scan={scanOf(entries)} onCancel={onCancel}>
          {({ leftOut, answered }) => <div data-testid="review" data-left-out={JSON.stringify([...leftOut])} data-answered={String(answered)} />}
        </ImportQuotaCheck>,
      ),
    );
    await settle();
    console.info(SUITE, "shown", { window: byTestId("import-quota-dialog")?.dataset.mode ?? null, review: review() });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("@req PAR-QUOTA-01 songs that fit open the review at once", async () => {
    await show(async () => figures(100_000_000));
    expect(byTestId("import-quota-dialog")).toBeNull();
    expect(review()).toEqual({ leftOut: [], answered: false });
  });

  it("@req PAR-QUOTA-01 songs that do not fit show the upgrade window before the review; closing it cancels the import", async () => {
    await show(async () => figures(5_000_000));
    expect(byTestId("import-quota-dialog")?.dataset.mode).toBe("batch");
    expect(review()).toBeNull();
    await click("import-quota-close");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(review()).toBeNull();
  });

  it("@req PAR-QUOTA-01 upgrading opens the review with every album", async () => {
    await show(async () => figures(5_000_000));
    await click("import-quota-upgrade");
    expect(review()).toEqual({ leftOut: [], answered: true });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("@req PAR-QUOTA-01 the albums the user does not pick are left out of the review", async () => {
    await show(async () => figures(5_000_000));
    await click("import-quota-choose");
    const meltway = [...document.querySelectorAll<HTMLElement>('[data-testid="import-quota-item"]')].find((item) => item.textContent?.includes("Meltway"));
    await act(async () => (meltway!.querySelector<HTMLElement>("input,button,[role=checkbox]") ?? meltway!).click());
    await click("import-quota-import-selected");
    expect(review()).toEqual({ leftOut: ["/music/mw/1.flac"], answered: true });
  });

  it("@req PAR-QUOTA-01 nearly full: keeping the current plan opens the review", async () => {
    await show(async () => figures(8_000_000));
    expect(byTestId("import-quota-dialog")?.dataset.mode).toBe("high-usage");
    await click("import-quota-continue");
    expect(review()).toEqual({ leftOut: [], answered: true });
  });

  it("@req PAR-QUOTA-01 storage that cannot be read opens the review", async () => {
    await show(async () => ({ ok: false, code: "request_failed", unreachable: true }));
    expect(review()).toEqual({ leftOut: [], answered: false });
  });

  it("@req PAR-QUOTA-01 an answer slower than 4 seconds opens the review, and coming late changes nothing", async () => {
    const answer = Promise.withResolvers<BillingResult<ParrotImportQuotaFigures>>();
    await show(() => answer.promise);
    await act(async () => void (await vi.advanceTimersByTimeAsync(3999)));
    expect(review()).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(review()).toEqual({ leftOut: [], answered: false });
    await act(async () => answer.resolve(figures(5_000_000)));
    await settle();
    expect(byTestId("import-quota-dialog")).toBeNull();
    expect(review()).toEqual({ leftOut: [], answered: false });
  });

  it("@req PAR-QUOTA-01 lyrics alone are not checked", async () => {
    await show(async () => figures(1), []);
    expect(importQuotaFigures).not.toHaveBeenCalled();
    expect(review()).toEqual({ leftOut: [], answered: false });
  });
});
