// @vitest-environment jsdom

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountAccess, AccountOverQuota } from "@space/shared/accountAccess";
import type { AccountOverQuotaTitles } from "@space/shared/api";
import { OverQuotaSign, REMOVED_SEEN_KEY } from "../src/renderer/src/components/OverQuotaSign";
// The titles dialog is a lazy chunk of the sign. Loaded cold inside a test, its module graph transform counted
// against the 10 s waits below: on a loaded runner (run 47404, suite 401 s against ~220 s) the dialog rendered only
// after the wait gave up. Imported here, it loads at collection and the sign's `lazy()` resolves from the cache.
import "../src/renderer/src/components/OverQuotaTitlesDialog";
import en from "../src/renderer/src/i18n/en.json";
import fr from "../src/renderer/src/i18n/fr.json";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  user: null as { id: string; access?: AccountAccess } | null,
  titles: null as unknown,
  storage: null as { plan: string; limitBytes: number; usedBytes: number; storageAddonCount?: number; reservedBytes?: number } | null,
  media: [] as Array<{ id: string }>,
  details: {} as Record<string, unknown>,
  offline: [] as Array<{ scope: unknown; title: string }>,
  billing: null as unknown,
  /** What `makeAutoScaleRoom` answers, and the account and billing read after it. */
  room: null as { result: string; access: AccountAccess; billing: unknown } | null,
  autoScale: [] as unknown[],
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({
    user: state.user,
    token: "tok",
    setUser: (user: typeof state.user) => {
      state.user = user;
    },
  }),
}));

vi.mock("@/api", () => ({
  getAccountOverQuotaTitles: vi.fn(async () => state.titles),
  getAccountStorage: vi.fn(async () => {
    if (!state.storage) throw new Error("offline");
    return state.storage;
  }),
  getBillingStatus: vi.fn(async () => state.billing),
  getMe: vi.fn(async () => ({ user: state.user, access: state.user?.access })),
  setAutoScale: vi.fn(async (_token: string, input: unknown) => {
    state.autoScale.push(input);
  }),
  makeAutoScaleRoom: vi.fn(async (_token: string, bytes: number) => {
    if (!state.room || !state.user) throw new Error("unexpected");
    state.autoScale.push(bytes);
    state.user = { ...state.user, access: state.room.access };
    state.billing = state.room.billing;
    return { result: state.room.result };
  }),
}));

vi.mock("@/components/StorageUpgradeDialog", () => ({
  default: ({ items, storage, onCancel }: { items: unknown[]; storage: { plan: string }; onCancel: () => void }) => (
    <button data-testid="upgrade-window" onClick={onCancel}>{`${storage.plan}:${items.length}`}</button>
  ),
}));

vi.mock("@/lib/libraryContext", () => {
  const fetchMediaDetails = async (id: string) => state.details[id] ?? null;
  return {
    useLibraryData: () => ({ media: state.media }),
    useLibraryActions: () => ({ fetchMediaDetails }),
  };
});

vi.mock("@/lib/useClientConfig", () => ({ useClientConfig: () => ({}) }));

vi.mock("@/components/OfflineDownloadConfirmDialog", () => ({
  default: ({ scope, details }: { scope: unknown; details: { title: string } }) => {
    state.offline.push({ scope, title: details.title });
    return <div data-testid="offline-confirm">{details.title}</div>;
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const GB = 1024 ** 3;

const accessWith = (overQuota: AccountOverQuota | null): AccountAccess => ({
  state: "paid",
  paidUntil: iso(20),
  billingPeriod: "monthly",
  wipeAt: null,
  qosTier: "paid",
  overQuota,
});

const timeline = (phase: "grace" | "frozen", deleting = false): AccountOverQuota => ({
  phase,
  since: iso(phase === "grace" ? -5 : -35),
  graceUntil: iso(phase === "grace" ? 25 : -5),
  deletionAt: iso(phase === "grace" ? 55 : 25),
  deleting,
});

const titlesOf = (overrides: Partial<AccountOverQuotaTitles>): AccountOverQuotaTitles => ({
  overQuota: null as unknown as AccountOverQuotaTitles["overQuota"],
  usedBytes: 120 * GB,
  limitBytes: 100 * GB,
  excessBytes: 20 * GB,
  atRisk: [],
  remainingOverBytes: 0,
  removed: [],
  refund: null,
  ...overrides,
});

const format = (placementId: string, fileId: string | null) => ({
  fileId,
  initKey: `media/${placementId}/init.mp4`,
  chunks: [{ key: `media/${placementId}/chunk-0.m4s` }],
});

const movie = {
  id: "m1",
  title: "Arrival",
  type: "movie",
  episodes: [],
  files: [],
  formats: [format("pl-movie", null)],
  audioTracks: [],
  subtitleTracks: [],
};

const show = {
  id: "s1",
  title: "Severance",
  type: "tv",
  episodes: [{ id: "ep-2-3", seasonNumber: 2, episodeNumber: 3 }],
  files: [{ id: "f1", season: 2, episode: 3 }],
  formats: [format("pl-episode", "f1")],
  audioTracks: [],
  subtitleTracks: [],
};

const makeI18n = async (lng: "en" | "fr") => {
  const instance = createInstance();
  await instance.init({
    lng,
    fallbackLng: "en",
    resources: { en: { translation: en }, fr: { translation: fr } },
    interpolation: { escapeValue: false },
  });
  return instance;
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

describe("OverQuotaSign (ACCT-OVER-01/04, UX-NOTICE-08)", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  const flush = async () => {
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 0);
        await promise;
      });
    }
  };

  const render = async (lng: "en" | "fr" = "en") => {
    const i18n = await makeI18n(lng);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nextProvider i18n={i18n}>
          <MemoryRouter initialEntries={["/library"]}>
            <OverQuotaSign />
            <Routes>
              <Route path="*" element={<LocationProbe />} />
            </Routes>
          </MemoryRouter>
        </I18nextProvider>
      );
    });
    await flush();
    return container;
  };

  const byTestId = (id: string) => document.body.querySelector(`[data-testid="${id}"]`);

  /** Waits for `id` (the dialog and the offline dialog are lazy chunks, slow to load the first time), then clicks it. */
  const click = async (id: string) => {
    await vi.waitFor(
      async () => {
        await flush();
        expect(byTestId(id), `missing ${id}`).not.toBeNull();
      },
      { timeout: 10_000, interval: 20 }
    );
    await act(async () => {
      (byTestId(id) as HTMLElement).click();
    });
    await flush();
  };

  /** Waits for the sign the fetched titles show (the removed notice exists only once `GET /account/over-quota` answered). */
  const shown = async () => {
    await vi.waitFor(
      async () => {
        await flush();
        expect(byTestId("over-quota-sign")).not.toBeNull();
      },
      { timeout: 10_000, interval: 20 }
    );
  };

  /** Waits until the dialog has named the placements (the library walk is async). */
  const named = async () => {
    await vi.waitFor(
      async () => {
        await flush();
        expect(byTestId("over-quota-dialog")).not.toBeNull();
        expect(byTestId("over-quota-loading")).toBeNull();
      },
      { timeout: 10_000, interval: 20 }
    );
  };

  const dump = (label: string) => {
    console.error(`=== [over-quota-sign:${label}] ===`);
    console.error(`user=${JSON.stringify(state.user)}`);
    console.error(`body:\n${document.body.innerHTML}`);
  };

  /** The whole notice: the chip's accessible label (and tooltip); the chip itself shows one or two words. */
  const message = () => byTestId("over-quota-sign")?.getAttribute("aria-label") ?? "";

  afterEach(() => {
    if (root) act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
    state.user = null;
    state.titles = null;
    state.storage = null;
    state.media = [];
    state.details = {};
    state.offline = [];
    state.billing = null;
    state.room = null;
    state.autoScale = [];
    window.localStorage.clear();
  });

  it("@req ACCT-OVER-01 @req UX-NOTICE-08 shows the grace phase with its end date and the excess as a top-bar chip, which opens the upgrade window with no title to name", async () => {
    const overQuota = timeline("grace");
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.titles = titlesOf({ overQuota, excessBytes: 20 * GB });
    state.storage = { plan: "tier1", limitBytes: 100 * GB, usedBytes: 120 * GB };
    await render();
    const sign = byTestId("over-quota-sign");
    try {
      expect(sign?.getAttribute("data-phase")).toBe("grace");
      // UX-NOTICE-08: a small chip, its words short, the whole notice in its label and tooltip.
      expect(sign?.tagName).toBe("BUTTON");
      expect(sign?.textContent).toBe("Over storage");
      expect(sign?.getAttribute("title")).toBe(message());
      const text = message();
      expect(text).toContain("over your plan's storage");
      expect(text).toContain("20");
      expect(text).toContain(String(new Date(overQuota.graceUntil).getFullYear()));
      expect(text).toContain("playback and uploads pause");
      await click("over-quota-sign");
      expect(byTestId("upgrade-window")?.textContent).toBe("tier1:0");
      expect(byTestId("location")?.textContent).toBe("/library");
      await click("upgrade-window");
      expect(byTestId("upgrade-window")).toBeNull();
    } catch (err) {
      dump("grace");
      throw err;
    }
  });

  it("@req ACCT-OVER-01 shows the frozen phase with the deletion date, in French too", async () => {
    const overQuota = timeline("frozen");
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.titles = titlesOf({ overQuota });
    await render("fr");
    try {
      expect(byTestId("over-quota-sign")?.getAttribute("data-phase")).toBe("frozen");
      const text = message();
      expect(text).toContain("la lecture et les envois sont suspendus");
      expect(text).toContain("les titres les plus récents seront supprimés");
      expect(byTestId("over-quota-sign")?.textContent).toBe("Stockage dépassé");
    } catch (err) {
      dump("frozen");
      throw err;
    }
  });

  it("@req ACCT-OVER-01 says the deletion is running while it runs", async () => {
    const overQuota = timeline("frozen", true);
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.titles = titlesOf({ overQuota });
    await render();
    expect(byTestId("over-quota-sign")?.getAttribute("data-phase")).toBe("deleting");
    expect(message()).toContain("being deleted until it fits");
  });

  it("@req ACCT-OVER-01 @req ACCT-OVER-04 names the titles at risk from the library, each with a download button", async () => {
    const overQuota = timeline("frozen");
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.media = [{ id: "s1" }, { id: "m1" }];
    state.details = { m1: movie, s1: show };
    state.titles = titlesOf({
      overQuota,
      atRisk: [
        { placementId: "pl-episode", bytes: 2 * GB, createdAt: iso(-1) },
        { placementId: "pl-movie", bytes: 8 * GB, createdAt: iso(-2) },
        { placementId: "pl-gone", bytes: 1 * GB, createdAt: iso(-3) },
      ],
      remainingOverBytes: 3 * GB,
    });
    await render();
    try {
      await click("over-quota-sign");
      await named();
      expect(byTestId("over-quota-dialog")).not.toBeNull();
      const atRisk = byTestId("over-quota-at-risk");
      expect(atRisk?.textContent).toContain(`Deleted on`);
      expect(atRisk?.textContent).toContain(String(new Date(overQuota.deletionAt).getFullYear()));
      expect(byTestId("over-quota-at-risk-pl-episode")?.textContent).toContain("Severance — S2E3");
      expect(byTestId("over-quota-at-risk-pl-movie")?.textContent).toContain("Arrival");
      expect(byTestId("over-quota-at-risk-pl-gone")?.textContent).toContain("Title no longer in your library");
      expect(byTestId("over-quota-download-pl-gone")).toBeNull();
      expect(byTestId("over-quota-remaining")?.textContent).toContain("still 3");
      // The rows keep the server's deletion order.
      const rows = Array.from(atRisk?.querySelectorAll('[data-testid^="over-quota-at-risk-pl-"]') ?? []).map((row) => row.getAttribute("data-testid"));
      expect(rows).toEqual(["over-quota-at-risk-pl-episode", "over-quota-at-risk-pl-movie", "over-quota-at-risk-pl-gone"]);

      await click("over-quota-download-pl-episode");
      await vi.waitFor(() => expect(byTestId("offline-confirm")?.textContent).toBe("Severance"), { timeout: 10_000 });
      expect(state.offline.at(-1)).toEqual({
        title: "Severance",
        scope: { kind: "episode", episodeId: "ep-2-3", seasonNumber: 2, episodeNumber: 3 },
      });
    } catch (err) {
      dump("at-risk");
      throw err;
    }
  });

  it("@req ACCT-OVER-01 the download of a movie at risk saves the whole movie offline", async () => {
    const overQuota = timeline("grace");
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.media = [{ id: "m1" }];
    state.details = { m1: movie };
    state.titles = titlesOf({ overQuota, atRisk: [{ placementId: "pl-movie", bytes: 8 * GB, createdAt: iso(-1) }] });
    await render();
    await click("over-quota-sign");
    await named();
    await click("over-quota-download-pl-movie");
    await vi.waitFor(() => expect(state.offline.at(-1)).toEqual({ title: "Arrival", scope: { kind: "movie" } }), { timeout: 10_000 });
    state.storage = { plan: "tier1", limitBytes: 100 * GB, usedBytes: 120 * GB };
    await click("over-quota-dialog-upgrade");
    expect(byTestId("over-quota-dialog")).toBeNull();
    expect(byTestId("upgrade-window")?.textContent).toBe("tier1:0");
  });

  const card = { id: "card_1", brand: "visa", last4: "0003", expirationMonth: 12, expirationYear: 2030 };
  const billingWith = (overrides: Record<string, unknown> = {}) => ({
    provider: "stancer",
    checkoutAllowed: true,
    checkoutBlockedReason: null,
    subscription: { live: true, cancelAtPeriodEnd: false, card },
    autoScaleOffered: true,
    autoScale: null,
    ...overrides,
  });

  const openTitles = async () => {
    const overQuota = timeline("grace");
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.media = [{ id: "m1" }];
    state.details = { m1: movie };
    state.titles = titlesOf({ overQuota, atRisk: [{ placementId: "pl-movie", bytes: 8 * GB, createdAt: iso(-1) }] });
    state.storage = { plan: "tier1", storageAddonCount: 0, limitBytes: 100 * GB, usedBytes: 120 * GB, reservedBytes: 0 };
    await render();
    await click("over-quota-sign");
    await named();
    return overQuota;
  };

  it("@req ACCT-OVER-01 turns the automatic plan on from the titles window, with its boxes, and closes it once the library fits", async () => {
    state.billing = billingWith();
    state.room = { result: "moved", access: accessWith(null), billing: billingWith({ autoScale: { billingPeriod: "monthly", enabledAt: iso(0), mayStoreAbove1080p: false, declined: null } }) };
    await openTitles();
    await click("over-quota-auto-switch");
    const turnOn = byTestId("over-quota-auto-turn-on") as HTMLButtonElement;
    expect(turnOn.disabled).toBe(true);
    await click("over-quota-auto-consent-terms");
    await click("over-quota-auto-consent-start-now");
    await click("over-quota-auto-turn-on");
    expect(state.autoScale).toEqual([{ enabled: true, billingPeriod: "monthly", acceptTerms: true, startNow: true }, 0]);
    expect(byTestId("over-quota-dialog")).toBeNull();
  });

  it("@req ACCT-OVER-01 keeps the titles window open when the saved card is refused, and leads to another card", async () => {
    state.billing = billingWith();
    const declined = { at: iso(0), retryAt: iso(1), code: "05" };
    state.room = {
      result: "declined",
      access: accessWith(timeline("grace")),
      billing: billingWith({ autoScale: { billingPeriod: "monthly", enabledAt: iso(0), mayStoreAbove1080p: false, declined } }),
    };
    await openTitles();
    await click("over-quota-auto-switch");
    await click("over-quota-auto-consent-terms");
    await click("over-quota-auto-consent-start-now");
    await click("over-quota-auto-turn-on");
    expect(byTestId("over-quota-auto-declined")).not.toBeNull();
    await click("over-quota-auto-other-card");
    expect(byTestId("over-quota-dialog")).toBeNull();
    expect(byTestId("upgrade-window")?.textContent).toBe("tier1:0");
  });

  it.each([
    ["the server does not offer the automatic plan", billingWith({ autoScaleOffered: false })],
    ["no card is saved", billingWith({ subscription: null })],
    ["billing cannot be read", null],
  ])("@req ACCT-OVER-01 offers only the upgrade while %s", async (_case, billing) => {
    state.billing = billing;
    await openTitles();
    expect(byTestId("over-quota-dialog-upgrade")).not.toBeNull();
    expect(byTestId("over-quota-auto")).toBeNull();
  });

  it("@req ACCT-OVER-01 opens the plan screen when the storage figures cannot be read", async () => {
    const overQuota = timeline("grace");
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.titles = titlesOf({ overQuota });
    await render();
    await click("over-quota-sign");
    expect(byTestId("location")?.textContent).toBe("/settings?section=account");
    expect(byTestId("upgrade-window")).toBeNull();
  });

  it("@req ACCT-OVER-04 lists the removed titles under “Removed for exceeding storage” with their date", async () => {
    const overQuota = timeline("frozen");
    state.user = { id: "u1", access: accessWith(overQuota) };
    state.media = [{ id: "m1" }];
    state.details = { m1: movie };
    const deletedAt = iso(-1);
    state.titles = titlesOf({
      overQuota,
      removed: [
        { placementId: "pl-movie", bytes: 8 * GB, deletedAt },
        { placementId: "pl-deleted", bytes: 2 * GB, deletedAt: iso(-2) },
      ],
    });
    await render();
    try {
      await click("over-quota-sign");
      await named();
      const removed = byTestId("over-quota-removed");
      expect(removed?.textContent).toContain("Removed for exceeding storage");
      expect(byTestId("over-quota-removed-pl-movie")?.textContent).toContain("Arrival");
      expect(byTestId("over-quota-removed-pl-movie")?.textContent).toContain(`Removed on`);
      expect(byTestId("over-quota-removed-pl-movie")?.textContent).toContain(String(new Date(deletedAt).getFullYear()));
      expect(byTestId("over-quota-removed-pl-deleted")?.textContent).toContain("Title no longer in your library");
      expect(byTestId("over-quota-at-risk")).toBeNull();
    } catch (err) {
      dump("removed");
      throw err;
    }
  });

  it("@req ACCT-OVER-04 tells an account back under its plan that titles were removed, until dismissed", async () => {
    state.user = { id: "u1", access: accessWith(null) };
    const deletedAt = iso(-1);
    state.titles = titlesOf({
      excessBytes: 0,
      removed: [
        { placementId: "pl-a", bytes: GB, deletedAt },
        { placementId: "pl-b", bytes: GB, deletedAt: iso(-2) },
      ],
    });
    await render();
    await shown();
    try {
      expect(byTestId("over-quota-sign")?.getAttribute("data-phase")).toBe("removed");
      expect(byTestId("over-quota-sign")?.textContent).toBe("Titles removed");
      expect(message()).toBe("2 titles were removed for exceeding your storage.");
      await click("over-quota-dismiss");
      expect(byTestId("over-quota-sign")).toBeNull();
      expect(window.localStorage.getItem(REMOVED_SEEN_KEY)).toBe(deletedAt);
    } catch (err) {
      dump("removed-sign");
      throw err;
    }
  });

  it("@req ACCT-OVER-04 a dismissed removal stays hidden; a later removal shows again", async () => {
    state.user = { id: "u1", access: accessWith(null) };
    const older = iso(-3);
    window.localStorage.setItem(REMOVED_SEEN_KEY, older);
    state.titles = titlesOf({ excessBytes: 0, removed: [{ placementId: "pl-a", bytes: GB, deletedAt: older }] });
    await render();
    expect(byTestId("over-quota-sign")).toBeNull();
    act(() => root?.unmount());
    root = null;
    container?.remove();

    state.titles = titlesOf({
      excessBytes: 0,
      removed: [
        { placementId: "pl-b", bytes: GB, deletedAt: iso(-1) },
        { placementId: "pl-a", bytes: GB, deletedAt: older },
      ],
    });
    await render();
    await shown();
    expect(message()).toBe("2 titles were removed for exceeding your storage.");
  });

  it("renders nothing for an account that fits and never lost a title", async () => {
    state.user = { id: "u1", access: accessWith(null) };
    state.titles = titlesOf({ excessBytes: 0 });
    await render();
    expect(byTestId("over-quota-sign")).toBeNull();
  });
});
