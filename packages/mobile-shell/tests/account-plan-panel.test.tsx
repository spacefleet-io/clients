/**
 * @test-id MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001
 * @level unit
 * @req ACCT-PLAN-14[parrot]
 * @req ACCT-PLAN-14[badger-mobile]
 * @why The phones' one plan panel (REL-FAM-03, used by Badger's Subscription screen and Parrot's Settings): an admin
 *   reads "Admin: unlimited storage" with no plan name or state (ACCT-PLAN-14); a paid account reads its plan and
 *   renewal date; an unpaid one its wipe date; storage shows the total and one line per app (STOR-USE-01); a failed
 *   load offers a retry that loads again; the row of the app that can read its titles opens to what each one takes. Renders the real panel with react-test-renderer against the English
 *   dictionary; React Native host components are plain strings.
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18next from "i18next";
import type { AccountStorageSummary, SubscriptionSummary } from "@space/shared/api";
import { setCaughtErrorSink } from "@space/error-report/caught";
import type { StorageByTitle } from "@space/shared/storageByTitle";

const api = vi.hoisted(() => ({
  getSubscription: vi.fn<(token: string) => Promise<SubscriptionSummary>>(),
  getAccountStorage: vi.fn<(token: string) => Promise<AccountStorageSummary>>(),
}));
vi.mock("@space/shared/api", () => api);
vi.mock("react-native", () => ({
  Platform: { isTV: false },
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
}));
// vi.mock factories are hoisted above every import, so this one loads the dictionary itself.
vi.mock("../src/i18n", async () => {
  const enDict = (await import("../src/i18n/en.json")).default;
  await i18next.init({
    resources: { en: { translation: enDict } },
    lng: "en",
    fallbackLng: "en",
    interpolation: { escapeValue: false },
  });
  const translate = (key: string, options?: Record<string, unknown>) => i18next.t(key, options);
  return { useTranslation: () => ({ t: translate, i18n: { language: "en" } }) };
});
vi.mock("../src/theme", () => {
  const colors = new Proxy({}, { get: () => "#888" });
  return { useMobileShellTheme: () => ({ colors }) };
});
vi.mock("lucide-react-native", () => ({ ChevronDown: "ChevronDown", ChevronUp: "ChevronUp" }));
vi.mock("../src/components/mobile-sky-cover", () => ({ useSkyScroll: () => ({}) }));
vi.mock("../src/components/mobile-founder", () => ({ MobileFounderBadge: "MobileFounderBadge" }));

import { MobileAccountPlanPanel, type MobileAccountPlanPanelProps } from "../src/components/mobile-account-plan-panel";

import { PageShownContext } from "../src/pageShown";

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <>
    {"Group"}
    {title}
    {children}
  </>
);

const STORAGE: AccountStorageSummary = {
  plan: "tier2",
  storageAddonCount: 0,
  limitBytes: 1_000_000_000_000,
  usedBytes: 3_000_000_000,
  reservedBytes: 0,
  usageRatio: 0.003,
  warningLevel: "ok",
  apps: [{ appId: "parrot", label: "Parrot", usedBytes: 3_000_000_000 }] as AccountStorageSummary["apps"],
  lastReconciledAt: null,
};

let renderer: ReactTestRenderer | null = null;
const mount = async (extra: Partial<MobileAccountPlanPanelProps> = {}) => {
  await act(async () => {
    renderer = create(<MobileAccountPlanPanel token="tok" Group={Group} {...extra} />);
  });
  return renderer!;
};
const texts = (root: ReactTestInstance) =>
  root.findAll((node) => (node.type as unknown) === "Text").map((node) => [node.props.children].flat().join(""));
const planTexts = (r: ReactTestRenderer) => texts(r.root.find((node) => node.props.testID === "account-plan"));

beforeEach(() => {
  api.getSubscription.mockReset();
  api.getAccountStorage.mockReset();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

describe("the phones' plan panel", () => {
  it("reads 'Admin: unlimited storage' for an admin, with no plan name or state", async () => {
    api.getSubscription.mockResolvedValue({ plan: "free", storageLimitGb: null, storageUsedGb: 0, storageAddonCount: 0, access: { state: "free" } } as SubscriptionSummary);
    api.getAccountStorage.mockResolvedValue({ ...STORAGE, limitBytes: null, usageRatio: 0 });
    const r = await mount();
    const plan = planTexts(r);
    console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001] admin", plan);
    expect(plan).toContain("Admin: unlimited storage");
    expect(plan.join(" ")).not.toMatch(/Free|Status/);
    expect(r.root.findAll((node) => (node.type as unknown) === "MobileFounderBadge")).toHaveLength(0);
    expect(r.root.findAll((node) => node.props.accessibilityRole === "progressbar")).toHaveLength(0);
    expect(api.getSubscription).toHaveBeenCalledWith("tok");
  });

  it("reads the plan, its state and its renewal date for a paid account, and storage per app", async () => {
    api.getSubscription.mockResolvedValue({ plan: "tier2", storageLimitGb: 1000, storageUsedGb: 3, storageAddonCount: 0, paidUntil: "2099-01-01T00:00:00.000Z", access: { state: "paid" } } as SubscriptionSummary);
    api.getAccountStorage.mockResolvedValue(STORAGE);
    const r = await mount();
    const plan = planTexts(r);
    console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001] paid", plan);
    expect(plan).toContain("Active");
    expect(plan).toContain("Renews on");
    expect(r.root.findAll((node) => (node.type as unknown) === "MobileFounderBadge")).toHaveLength(1);
    const storage = texts(r.root.find((node) => node.props.testID === "account-storage"));
    expect(storage).toContain("Parrot");
    expect(r.root.findAll((node) => node.props.accessibilityRole === "progressbar")).toHaveLength(1);
  });

  it("warns an unpaid account of the wipe date", async () => {
    api.getSubscription.mockResolvedValue({ plan: "tier1", storageLimitGb: 100, storageUsedGb: 3, storageAddonCount: 0, paidUntil: "2020-01-01T00:00:00.000Z", access: { state: "unpaid", wipeAt: "2099-12-16T12:00:00.000Z" } } as SubscriptionSummary);
    api.getAccountStorage.mockResolvedValue(STORAGE);
    const plan = planTexts(await mount());
    console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001] unpaid", plan);
    expect(plan).toContain("Ended on");
    expect(plan.some((line) => line.startsWith("Files are deleted on "))).toBe(true);
  });

  it("offers a retry after a failed load, and the retry loads again", async () => {
    api.getSubscription.mockRejectedValueOnce(new Error("offline"));
    api.getAccountStorage.mockResolvedValue(STORAGE);
    const r = await mount();
    const retry = r.root.find((node) => (node.type as unknown) === "Pressable");
    expect(r.root.findAll((node) => node.props.testID === "account-plan")).toHaveLength(0);
    api.getSubscription.mockResolvedValue({ plan: "tier2", storageLimitGb: 1000, storageUsedGb: 3, storageAddonCount: 0, access: { state: "paid" } } as SubscriptionSummary);
    await act(async () => {
      retry.props.onPress();
    });
    expect(api.getSubscription).toHaveBeenCalledTimes(2);
    expect(r.root.findAll((node) => (node.type as unknown) === "Pressable")).toHaveLength(0);
    expect(planTexts(r)).toContain("Active");
  });

  it("reads the figures again when its page comes back on screen, and keeps them when that read fails", async () => {
    const paid = { plan: "tier2", storageLimitGb: 1000, storageUsedGb: 3, storageAddonCount: 0, access: { state: "paid" } } as SubscriptionSummary;
    api.getSubscription.mockResolvedValue(paid);
    api.getAccountStorage.mockResolvedValue(STORAGE);
    const page = (shown: boolean) => (
      <PageShownContext.Provider value={shown}>
        <MobileAccountPlanPanel token="tok" Group={Group} />
      </PageShownContext.Provider>
    );
    const show = (shown: boolean) => act(async () => (renderer ? renderer.update(page(shown)) : void (renderer = create(page(shown)))));
    const used = () => texts(renderer!.root.find((node) => node.props.testID === "account-storage")).join(" ");
    await show(true);
    expect(used()).toContain("Used 3.0 GB");

    api.getAccountStorage.mockResolvedValue({ ...STORAGE, usedBytes: 5_000_000_000 });
    await show(false);
    expect(api.getAccountStorage, "nothing is read for a page nobody sees").toHaveBeenCalledTimes(1);
    await show(true);
    expect(used()).toContain("Used 5.0 GB");

    api.getAccountStorage.mockRejectedValue(new Error("offline"));
    await show(false);
    await show(true);
    expect(api.getAccountStorage).toHaveBeenCalledTimes(3);
    expect(used()).toContain("Used 5.0 GB");
    expect(renderer!.root.findAll((node) => (node.type as unknown) === "Pressable")).toHaveLength(0);
  });

  describe("what each title takes", () => {
    const TITLES = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `Film ${i}`, detail: null, usedBytes: (20 - i) * 10_000_000 }));
    const used = TITLES.reduce((sum, title) => sum + title.usedBytes, 0);
    const byTitle = (load: () => Promise<StorageByTitle>) => ({ appId: "badger", load }) as const;
    const press = async (r: ReactTestRenderer, label: string) => {
      const target = r.root.find((node) => typeof node.type === "string" && String(node.props.accessibilityLabel ?? "").startsWith(label));
      await act(async () => {
        target.props.onPress();
      });
    };
    const OPEN = "See what takes space in Badger";
    const listTexts = (r: ReactTestRenderer) => texts(r.root.find((node) => node.props.testID === "account-storage-by-title"));

    beforeEach(() => {
      api.getSubscription.mockResolvedValue({ plan: "tier2", storageLimitGb: 1000, storageUsedGb: 3, storageAddonCount: 0, access: { state: "paid" } } as SubscriptionSummary);
      api.getAccountStorage.mockResolvedValue({
        ...STORAGE,
        apps: [{ appId: "badger", label: "Badger", usedBytes: used + 5_000_000 }, ...STORAGE.apps] as AccountStorageSummary["apps"],
      });
    });

    // @req STOR-USE-01[badger-mobile,badger-tv,parrot,parrot-tv]
    it("reads nothing before it is opened, then lists the biggest titles, more on demand, and everything else", async () => {
      const load = vi.fn(async () => ({ totalBytes: used + 5_000_000, titles: TITLES, otherBytes: 5_000_000 }));
      const r = await mount({ byTitle: byTitle(load) });
      expect(load).not.toHaveBeenCalled();
      expect(texts(r.root)).toContain("Open Parrot to see what takes space there");
      await press(r, OPEN);
      const first = listTexts(r);
      console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001] titles", first);
      expect(first.slice(0, 2)).toEqual(["Film 0", "200 MB"]);
      expect(first).toContain("Film 9");
      expect(first).not.toContain("Film 10");
      expect(first).toContain("Everything else");
      expect(first).toContain("5 MB");
      await press(r, "Show more");
      expect(listTexts(r)).toContain("Film 11");
      expect(listTexts(r)).not.toContain("Show more");
      await press(r, OPEN);
      expect(r.root.findAll((node) => node.props.testID === "account-storage-by-title")).toHaveLength(0);
      await press(r, OPEN);
      expect(load).toHaveBeenCalledTimes(2);
    });

    // @bugfix @regression-proof
    it("reads a title under a megabyte in kilobytes, never as 0 MB", async () => {
      const title = { id: "b", title: "Emma", detail: null, usedBytes: 161_000 };
      const r = await mount({ byTitle: byTitle(async () => ({ totalBytes: 161_000, titles: [title], otherBytes: 0 })) });
      await press(r, OPEN);
      expect(listTexts(r).slice(0, 2)).toEqual(["Emma", "161 KB"]);
    });

    // @req STOR-USE-01[badger-mobile,badger-tv,parrot,parrot-tv]
    it("says when the list could not load, and tries again", async () => {
      const load = vi
        .fn<() => Promise<StorageByTitle>>()
        .mockRejectedValueOnce(new TypeError("Network request failed"))
        .mockResolvedValue({ totalBytes: 10_000_000, titles: [], otherBytes: 10_000_000 });
      const r = await mount({ byTitle: byTitle(load) });
      await press(r, OPEN);
      expect(listTexts(r)).toContain("Couldn't load what takes space.");
      await press(r, i18next.t("subscription.retry"));
      const after = listTexts(r);
      console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001] after retry", after);
      expect(after).not.toContain("Couldn't load what takes space.");
      expect(after).toContain("Everything else");
    });

    // @req STOR-USE-01[badger-tv,parrot-tv]
    it("lets the TV remote stop on every line of the list, so a long one scrolls", async () => {
      const Focusable = "Focusable" as unknown as NonNullable<MobileAccountPlanPanelProps["Focusable"]>;
      const r = await mount({ Focusable, byTitle: byTitle(async () => ({ totalBytes: used + 1, titles: TITLES, otherBytes: 1 })) });
      await press(r, OPEN);
      const list = r.root.find((node) => node.props.testID === "account-storage-by-title");
      // Ten titles, "Show more" and everything else.
      expect(list.findAll((node) => (node.type as unknown) === "Focusable")).toHaveLength(12);
    });

    // @bugfix @regression-proof
    it("keeps the TV ring off the text of a storage line, and leaves phones as they were", async () => {
      const source = byTitle(async () => ({ totalBytes: used + 1, titles: TITLES, otherBytes: 1 }));
      const flat = (style: unknown): Record<string, unknown> =>
        Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : ((style || {}) as Record<string, unknown>);
      const paddings = (r: ReactTestRenderer) =>
        r.root
          .findAll((node) => typeof node.type === "string" && node.props.style)
          .map((node) => ({ label: String(node.props.accessibilityLabel ?? node.props.accessibilityRole ?? ""), ...flat(node.props.style) }) as Record<string, unknown>)
          .filter((style) => style.marginHorizontal !== undefined)
          .map((style) => ({ label: style.label, inside: style.paddingHorizontal, outside: style.marginHorizontal }));

      const Focusable = "Focusable" as unknown as NonNullable<MobileAccountPlanPanelProps["Focusable"]>;
      const tv = await mount({ Focusable, byTitle: source });
      await press(tv, OPEN);
      const onTv = paddings(tv);
      console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-002] TV lines", JSON.stringify(onTv));
      // The opening line, ten titles and everything else.
      expect(onTv).toHaveLength(12);
      for (const line of onTv) {
        expect(line.inside).toBeGreaterThan(0);
        // Widened by as much as it is padded: the text stays aligned with the lines around it.
        expect(line.outside).toBe(-(line.inside as number));
      }

      const phone = await mount({ byTitle: source });
      await press(phone, OPEN);
      expect(paddings(phone)).toEqual([]);
    });
  });

  /** @req REL-LOG-06[parrot,badger-mobile] */
  it("@req REL-LOG-06[parrot,badger-mobile] a load that never reached the server shows the retry but opens no error report; a server failure does", async () => {
    const reported: unknown[] = [];
    setCaughtErrorSink((error, tags) => void reported.push([error instanceof Error ? error.message : error, tags]));
    try {
      api.getSubscription.mockRejectedValueOnce(new TypeError("Network request failed"));
      api.getAccountStorage.mockResolvedValue(STORAGE);
      const r = await mount();
      expect(r.root.findAll((node) => (node.type as unknown) === "Pressable")).toHaveLength(1);
      console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001] offline reported", JSON.stringify(reported));
      expect(reported).toEqual([]);
      act(() => renderer?.unmount());
      renderer = null;

      api.getSubscription.mockRejectedValueOnce(new Error("server answered 500"));
      await mount();
      console.info("[MOBILE-SHELL-ACCOUNT-PLAN-PANEL-001] server failure reported", JSON.stringify(reported));
      expect(reported).toEqual([["server answered 500", { shown: "account" }]]);
    } finally {
      setCaughtErrorSink(undefined);
    }
  });
});
