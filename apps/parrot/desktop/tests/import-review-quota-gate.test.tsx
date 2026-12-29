// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-IMPORT-QUOTA-001
 * @level integration (real ImportReview dialog, real upgrade window, shared verdict and plan change; `window.parrot` mocked)
 * @why 2026-12-13: a Free 20 GB account imported far more than 20 GB from a desktop app and was never stopped at the
 *   import's confirm. Parrot's "Import n songs" must check, on figures read at that click, that the import fits the
 *   account (with what this computer still has to upload), and offer the plan that holds it, or fewer albums.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AccountStorageSummary } from "@space/shared/api";
import { parrotFileAlbums, type ParrotImportQuotaFigures, type ParrotImportSelection } from "@space/parrot-ingest/review";
import ImportReview from "../src/renderer/src/ImportReview";
import { translator } from "../src/renderer/src/i18n";
import type { BillingResult } from "@space/desktop-shell/plan-types";
import type { ParrotImportScan, ParrotScanEntry } from "../src/shared/ipc";

const SUITE = "[parrot-import-quota]";
/** Each song: 1 MB of file and a 3 min light copy (64 kbps: 1.44 MB). */
const SONG_BYTES = 1_000_000 + 1_440_000;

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
/** Two albums: Hollow Signal (2 songs, 4.88 MB) and Meltway (1 song, 2.44 MB): 7.32 MB in all. */
const ENTRIES = [entry("/music/hs/1.flac", "Hollow Signal", 1), entry("/music/hs/2.flac", "Hollow Signal", 2), entry("/music/mw/1.flac", "Meltway", 1)];
const SCAN: ParrotImportScan = {
  folders: ["/music"],
  entries: ENTRIES,
  albums: parrotFileAlbums(ENTRIES).length,
  artists: 1,
  totalBytes: 3_000_000,
  unreadable: [],
  lyrics: [],
};
const ALL_FILES = ENTRIES.map((one) => one.file);

const storage = (limitBytes: number | null, usedBytes = 0): AccountStorageSummary => ({
  plan: "free",
  storageAddonCount: 0,
  limitBytes,
  usedBytes,
  reservedBytes: 0,
  usageRatio: limitBytes ? usedBytes / limitBytes : 0,
  warningLevel: "ok",
  apps: [],
  lastReconciledAt: null,
});
const figures = (limitBytes: number | null, pendingLocalBytes = 0, usedBytes = 0): BillingResult<ParrotImportQuotaFigures> => ({
  ok: true,
  value: { storage: storage(limitBytes, usedBytes), pendingLocalBytes, billingPeriod: "monthly" },
});
const STANDIN = { provider: "standin", checkoutAllowed: false, checkoutBlockedReason: "billing_provider_standin", subscription: null };

describe("Parrot desktop import review: the import must fit the account (PAR-QUOTA-01)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let parrot: Record<string, Mock>;
  let done = 0;
  const started = vi.fn<(name: string | null) => void>();

  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 0);
        await promise;
      }
    });
  };
  const byTestId = (id: string) => [...document.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
  const one = (id: string) => {
    const found = byTestId(id)[0];
    expect(found, id).toBeTruthy();
    return found;
  };
  const click = async (element: HTMLElement) => {
    await act(async () => element.click());
    await flush();
  };
  const confirmButton = () => one("import-review-confirm") as HTMLButtonElement;
  const importedFiles = () => parrot.confirmImport.mock.calls.map((call) => (call[0] as ParrotImportSelection).map((item) => item.file));

  const show = async (answers: Array<BillingResult<ParrotImportQuotaFigures> | Promise<BillingResult<ParrotImportQuotaFigures>>>, room: { leftOut?: ReadonlySet<string>; storageAnswered?: boolean } = {}) => {
    const queue = [...answers];
    parrot = {
      importCover: vi.fn(async () => null),
      matchImportAlbum: vi.fn(async () => ({ kind: "found", albums: [], unidentified: [] })),
      stopImportAlbumMatch: vi.fn(async () => undefined),
      importAlbumPictures: vi.fn(async () => []),
      pickImportCoverImage: vi.fn(async () => null),
      importArtistPhoto: vi.fn(async () => ({ photo: null, credit: null })),
      searchImportAlbums: vi.fn(async () => ({ kind: "found", results: [] })),
      cancelImport: vi.fn(async () => undefined),
      confirmImport: vi.fn(async () => undefined),
      importQuotaFigures: vi.fn(async () => {
        const next = queue.shift();
        if (!next) throw new Error("no more quota figures in this test");
        return next;
      }),
      getBillingStatus: vi.fn(async () => ({ ok: true, value: STANDIN })),
      updateSubscription: vi.fn(async () => ({ ok: true, value: { outcome: "applied" } })),
      getCheckoutQuote: vi.fn(),
      startCheckout: vi.fn(),
      completePayment: vi.fn(),
      onPaymentReturn: vi.fn(() => () => undefined),
    };
    Object.defineProperty(window, "parrot", { configurable: true, value: parrot });
    await act(async () =>
      root.render(
        <ImportReview
          t={translator("en")}
          language="en"
          scan={SCAN}
          tracks={[]}
          {...room}
          onStarted={started}
          onDone={() => {
            done += 1;
          }}
        />,
      ),
    );
    await flush();
    console.info(SUITE, "review shown, confirm enabled:", !confirmButton().disabled);
  };
  const report = (step: string) =>
    console.info(SUITE, step, {
      quotaCalls: parrot.importQuotaFigures.mock.calls.length,
      imported: importedFiles(),
      window: byTestId("import-quota-dialog")[0]?.dataset.mode ?? null,
      checkFailed: byTestId("import-quota-check-failed").length > 0,
      done,
    });

  beforeEach(() => {
    done = 0;
    started.mockReset();
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("@req PAR-QUOTA-01 @req ACCT-SCALE-02 an import that fits goes ahead at once, on figures read at the click", async () => {
    await show([figures(100_000_000)]);
    await click(confirmButton());
    report("fits");
    expect(parrot.importQuotaFigures).toHaveBeenCalledTimes(1);
    expect(byTestId("import-quota-dialog")).toHaveLength(0);
    expect(importedFiles()).toEqual([ALL_FILES]);
    expect(done).toBe(1);
    // The automatic plan is suggested from here, once the import runs. Two albums: no one name to say.
    expect(started.mock.calls).toEqual([[null]]);
  });

  it("@req PAR-QUOTA-01 an import that does not fit shows the upgrade window and imports nothing; closing it keeps it that way", async () => {
    await show([figures(5_000_000)]);
    await click(confirmButton());
    report("does not fit");
    expect(one("import-quota-dialog").dataset.mode).toBe("batch");
    expect(one("import-quota-offer").textContent).toContain("Mini");
    expect(parrot.confirmImport).not.toHaveBeenCalled();
    await click(one("import-quota-close"));
    report("cancelled");
    expect(byTestId("import-quota-dialog")).toHaveLength(0);
    expect(parrot.confirmImport).not.toHaveBeenCalled();
    expect(done).toBe(0);
    expect(started).not.toHaveBeenCalled();
    expect(confirmButton().disabled).toBe(false);
  });

  it("@req PAR-QUOTA-01 'import only these' imports only the ticked albums, once they fit", async () => {
    await show([figures(5_000_000)]);
    await click(confirmButton());
    await click(one("import-quota-choose"));
    const items = byTestId("import-quota-item");
    console.info(SUITE, "items", items.map((item) => item.dataset.itemId));
    expect(items).toHaveLength(2);
    const importSelected = () => one("import-quota-import-selected") as HTMLButtonElement;
    // Every album starts ticked, and both together do not fit: the only way on is the plan.
    expect(byTestId("import-quota-import-selected")).toHaveLength(0);
    expect(byTestId("import-quota-see-plan")).toHaveLength(1);
    // Hollow Signal alone (4.88 MB of 5 MB) fits.
    const meltway = byTestId("import-quota-item").find((item) => item.textContent?.includes("Meltway"));
    expect(meltway).toBeTruthy();
    await click(meltway!.querySelector<HTMLElement>("input,button,[role=checkbox]") ?? meltway!);
    expect(importSelected().disabled).toBe(false);
    await click(importSelected());
    report("only these");
    expect(importedFiles()).toEqual([["/music/hs/1.flac", "/music/hs/2.flac"]]);
    expect(done).toBe(1);
  });

  it("@req PAR-QUOTA-01 storage that cannot be read holds the import with a message; a retry that reads it imports", async () => {
    await show([{ ok: false, code: "request_failed", unreachable: true }, figures(100_000_000)]);
    await click(confirmButton());
    report("storage unreadable");
    expect(one("import-quota-check-failed").textContent).toContain("Couldn't check your storage space");
    expect(parrot.confirmImport).not.toHaveBeenCalled();
    expect(confirmButton().disabled).toBe(false);
    await click(confirmButton());
    report("retried");
    expect(parrot.importQuotaFigures).toHaveBeenCalledTimes(2);
    expect(byTestId("import-quota-check-failed")).toHaveLength(0);
    expect(importedFiles()).toEqual([ALL_FILES]);
  });

  it("@req PAR-QUOTA-01 not signed in: the import is held the same way", async () => {
    await show([{ ok: false, code: "auth_required" }]);
    await click(confirmButton());
    report("signed out");
    expect(byTestId("import-quota-check-failed")).toHaveLength(1);
    expect(parrot.confirmImport).not.toHaveBeenCalled();
  });

  it("@req PAR-QUOTA-01 what this computer still has to upload pushes an import that would fit over", async () => {
    // 7.32 MB in 10 MB fits (73%); with 5 MB of earlier imports still to upload it does not.
    await show([figures(10_000_000, 5_000_000)]);
    await click(confirmButton());
    report("pending bytes");
    expect(one("import-quota-dialog").dataset.mode).toBe("batch");
    expect(parrot.confirmImport).not.toHaveBeenCalled();
  });

  const AUTO_SCALE = { billingPeriod: "monthly" as const, enabledAt: "2026-12-01T00:00:00.000Z", mayStoreAbove1080p: false, declined: null };
  const withAutoScale = (): BillingResult<ParrotImportQuotaFigures> => {
    const full = figures(5_000_000);
    return full.ok ? { ok: true, value: { ...full.value, autoScale: AUTO_SCALE } } : full;
  };

  it("@req ACCT-SCALE-01 with the automatic plan on, an import that does not fit moves the plan up and goes ahead with no window", async () => {
    await show([withAutoScale()]);
    parrot.makeAutoScaleRoom = vi.fn(async () => ({ ok: true, value: { result: "moved" } }));
    await click(confirmButton());
    report("moved up");
    expect(parrot.makeAutoScaleRoom.mock.calls[0]?.[0]).toBeGreaterThan(5_000_000);
    expect(byTestId("import-quota-dialog")).toHaveLength(0);
    expect(importedFiles()).toEqual([ALL_FILES]);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("@req ACCT-SCALE-03 a card refused for the automatic move imports nothing and asks for another card", async () => {
    await show([withAutoScale()]);
    parrot.makeAutoScaleRoom = vi.fn(async () => ({ ok: true, value: { result: "declined" } }));
    parrot.getBillingStatus.mockResolvedValue({
      ok: true,
      value: {
        provider: "stancer",
        checkoutAllowed: true,
        checkoutBlockedReason: null,
        subscription: null,
        autoScale: { ...AUTO_SCALE, declined: { at: "2026-12-28T00:00:00.000Z", reason: "refused", retryAt: "2026-12-29T00:00:00.000Z" } },
      },
    });
    await click(confirmButton());
    report("card refused");
    expect(importedFiles()).toEqual([]);
    expect(started).not.toHaveBeenCalled();
    expect(byTestId("import-quota-dialog")).toHaveLength(1);
    expect(one("import-quota-card-refused").textContent).toBeTruthy();
  });

  it("@req PAR-QUOTA-01 upgrading to the offered plan carries the import on by itself", async () => {
    await show([figures(5_000_000)]);
    await click(confirmButton());
    const upgrade = one("import-quota-upgrade") as HTMLButtonElement;
    expect(upgrade.disabled).toBe(false);
    await click(upgrade);
    report("upgraded");
    expect(parrot.updateSubscription).toHaveBeenCalledWith("mini", expect.objectContaining({ addonCount: 0 }));
    expect(importedFiles()).toEqual([ALL_FILES]);
    expect(byTestId("import-quota-dialog")).toHaveLength(0);
    expect(done).toBe(1);
  });

  it("@req PAR-QUOTA-01 an import that leaves the account over 90% full asks first; Continue imports", async () => {
    // 7.32 MB in 8 MB: 92% full after.
    await show([figures(8_000_000)]);
    await click(confirmButton());
    report("high usage");
    expect(one("import-quota-dialog").dataset.mode).toBe("high-usage");
    expect(parrot.confirmImport).not.toHaveBeenCalled();
    await click(one("import-quota-continue"));
    report("continued");
    expect(importedFiles()).toEqual([ALL_FILES]);
  });

  it("@req PAR-UP-05 an import that cannot start says so and can be asked again", async () => {
    await show([figures(100_000_000), figures(100_000_000)]);
    parrot.confirmImport.mockRejectedValueOnce(new Error("disk full"));
    await click(confirmButton());
    report("confirm failed");
    expect(byTestId("import-confirm-failed")).toHaveLength(1);
    expect([done, started.mock.calls.length]).toEqual([0, 0]);
    await click(confirmButton());
    expect(byTestId("import-confirm-failed")).toHaveLength(0);
    expect(done).toBe(1);
  });

  it("@req PAR-QUOTA-01 over 90% full is not asked twice: answered before the review, the confirm imports", async () => {
    await show([figures(8_000_000)], { storageAnswered: true });
    await click(confirmButton());
    report("already answered, high usage");
    expect(byTestId("import-quota-dialog")).toHaveLength(0);
    expect(importedFiles()).toEqual([ALL_FILES]);
  });

  it("@req PAR-QUOTA-01 an import that does not fit is stopped at the confirm even after an answer", async () => {
    await show([figures(5_000_000)], { storageAnswered: true });
    await click(confirmButton());
    report("already answered, does not fit");
    expect(one("import-quota-dialog").dataset.mode).toBe("batch");
    expect(parrot.confirmImport).not.toHaveBeenCalled();
  });

  it("@req PAR-QUOTA-01 albums left out before the review start unticked and are not imported", async () => {
    await show([figures(100_000_000)], { leftOut: new Set(["/music/mw/1.flac"]) });
    await click(confirmButton());
    report("left out");
    expect(importedFiles()).toEqual([["/music/hs/1.flac", "/music/hs/2.flac"]]);
  });

  it("@req PAR-QUOTA-01 an unlimited account is never asked", async () => {
    await show([figures(null, 50_000_000_000, 900_000_000_000_000)]);
    await click(confirmButton());
    report("unlimited");
    expect(byTestId("import-quota-dialog")).toHaveLength(0);
    expect(importedFiles()).toEqual([ALL_FILES]);
  });

  it("@req PAR-QUOTA-01 the confirm stays greyed while the check runs: a second click imports nothing more", async () => {
    const answer = Promise.withResolvers<BillingResult<ParrotImportQuotaFigures>>();
    await show([answer.promise]);
    await click(confirmButton());
    console.info(SUITE, "checking, confirm disabled:", confirmButton().disabled);
    expect(confirmButton().disabled).toBe(true);
    await click(confirmButton());
    await act(async () => answer.resolve(figures(100_000_000)));
    await flush();
    report("after the check");
    expect(parrot.importQuotaFigures).toHaveBeenCalledTimes(1);
    expect(importedFiles()).toEqual([ALL_FILES]);
  });

  it("@req PAR-QUOTA-01 the import's size counts each song's file and its light copy", async () => {
    // Exactly the 7.32 MB the three songs need: fits, but 100% full, so it asks; one byte less does not fit.
    await show([figures(3 * SONG_BYTES - 1)]);
    await click(confirmButton());
    report("one byte short");
    expect(one("import-quota-dialog").dataset.mode).toBe("batch");
  });
});
