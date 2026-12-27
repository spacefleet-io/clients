// @vitest-environment jsdom
/**
 * Spec INGS-QUOTA-01, last bullet: an upload the server refuses because the account is
 * full is never shown as a bare "Failed". The jobs sidebar explains it in plain words and
 * opens the upgrade window sized for what was refused.
 */
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountStorageSummary } from "@space/shared/api";
import type StorageUpgradeDialog from "../src/renderer/src/components/StorageUpgradeDialog";
import QuotaUploadsNotice, { isUploadQuotaExceededJobError } from "../src/renderer/src/components/QuotaUploadsNotice";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = "[quota-uploads-notice]";
const GIB = 1024 ** 3;
type StorageUpgradeProps = React.ComponentProps<typeof StorageUpgradeDialog>;

vi.mock("@space/ui", () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) => {
    const { variant: _variant, size: _size, ...rest } = props;
    return <button {...rest}>{children}</button>;
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars ? `${key}${JSON.stringify(vars)}` : key),
    i18n: { language: "en" },
  }),
}));

vi.mock("../src/renderer/src/auth", () => ({
  useAuth: () => ({ token: "token", user: { id: "user-1" } }),
}));

const getAccountStorage = vi.fn();
vi.mock("../src/renderer/src/api", () => ({
  getAccountStorage: (...args: unknown[]) => getAccountStorage(...args),
}));

const upgradeWindow = vi.hoisted(() => ({ props: null as StorageUpgradeProps | null }));
vi.mock("../src/renderer/src/components/StorageUpgradeDialog", () => ({
  default: (props: StorageUpgradeProps) => {
    upgradeWindow.props = props;
    return <div data-testid="upgrade-window" />;
  },
}));

const jobs = vi.hoisted(() => ({ byId: new Map<string, unknown>() }));
vi.mock("../src/renderer/src/lib/runtimeJobsStore", () => ({ getSnapshot: () => jobs }));

const storage = (plan: string, limitGb: number, usedGb: number): AccountStorageSummary => ({
  plan,
  storageAddonCount: 0,
  limitBytes: limitGb * GIB,
  usedBytes: usedGb * GIB,
  reservedBytes: 0,
  usageRatio: usedGb / limitGb,
  warningLevel: usedGb >= limitGb ? "blocked" : "ok",
  apps: [],
  lastReconciledAt: null,
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const byTestId = <T extends HTMLElement = HTMLElement>(id: string) =>
  container?.querySelector<T>(`[data-testid="${id}"]`) ?? null;

const dump = (label: string) => {
  console.error(`=== ${P}:${label} ===`);
  console.error(`getAccountStorage calls=${JSON.stringify(getAccountStorage.mock.calls)}`);
  console.error(`text:\n${container?.textContent ?? "(no container)"}`);
};

const flush = async (rounds = 3) => {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 0);
      await promise;
    });
  }
};

beforeEach(() => {
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  getAccountStorage.mockReset();
  jobs.byId.clear();
  upgradeWindow.props = null;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  window.localStorage.clear();
});

describe("isUploadQuotaExceededJobError", () => {
  it("@req INGS-QUOTA-01 recognises the storage API's 'account full' refusals and nothing else", () => {
    const cases: Array<[string | null | undefined, boolean]> = [
      ["upload_quota_exceeded", true],
      ["storage API 413: {\"error\":\"upload_quota_exceeded\"}", true],
      ["lab.errors.uploadQuotaExceeded", true],
      ["storage_quota_blocked", true],
      ["lab.errors.storageQuotaBlocked", true],
      ["subscription_unpaid", false],
      ["lab.errors.uploadQuotaUnavailable", false],
      ["lab.errors.processingFailed", false],
      [null, false],
      [undefined, false],
    ];
    const results = cases.map(([error]) => [error, isUploadQuotaExceededJobError(error)]);
    console.info(`${P}:predicate ${JSON.stringify(results)}`);
    expect(results).toEqual(cases);
  });
});

describe("QuotaUploadsNotice", () => {
  it("@req INGS-QUOTA-01 explains the refused upload and opens the upgrade window sized for the refused and queued uploads", async () => {
    getAccountStorage.mockResolvedValue(storage("tier1", 100, 100));
    const sizeMb = 8 * 1024;
    jobs.byId.set("refused", { jobId: "refused", kind: "source", status: "failed", errorMessage: "upload_quota_exceeded", payload: { sizeMb } });
    jobs.byId.set("queued", { jobId: "queued", kind: "source", status: "queued", payload: { sizeMb } });
    jobs.byId.set("broken", { jobId: "broken", kind: "source", status: "failed", errorMessage: "lab.errors.processingFailed", payload: { sizeMb } });
    const onRoomChange = vi.fn();
    await act(async () => {
      root?.render(<QuotaUploadsNotice onRoomChange={onRoomChange} />);
    });
    await flush();
    try {
      expect(byTestId("quota-uploads-notice")?.textContent).toContain("ingestion.quota.uploadRefused");
      expect(byTestId("quota-uploads-notice-upgrade")?.textContent).toContain("account.plans.tier2.title");
      expect(byTestId("upgrade-window")).toBeNull();
      expect(onRoomChange).toHaveBeenLastCalledWith(false);
      await act(async () => byTestId("quota-uploads-notice-upgrade")?.click());
      await vi.waitFor(async () => {
        await flush(1);
        expect(byTestId("upgrade-window")).not.toBeNull();
      });
      expect(upgradeWindow.props).toMatchObject({ items: [], pendingLocalBytes: 16 * GIB, storage: { plan: "tier1" } });

      await act(async () => upgradeWindow.props?.onCancel());
      expect(byTestId("upgrade-window")).toBeNull();
      expect(byTestId("quota-uploads-notice-upgrade")).not.toBeNull();

      await act(async () => byTestId("quota-uploads-notice-upgrade")?.click());
      await act(async () => upgradeWindow.props?.onContinue([], "upgraded", storage("tier2", 400, 100)));
      expect(byTestId("upgrade-window")).toBeNull();
      expect(byTestId("quota-uploads-notice")?.textContent).toBe("ingestion.quota.uploadRefusedUpgraded");
      expect(onRoomChange).toHaveBeenLastCalledWith(true);
    } catch (err) {
      dump("upgrade");
      throw err;
    }
  });

  it("@req INGS-QUOTA-01 still explains the refusal when the storage figures cannot be read", async () => {
    getAccountStorage.mockRejectedValue(new Error("offline"));
    await act(async () => {
      root?.render(<QuotaUploadsNotice />);
    });
    await flush();
    console.info(`${P}:offline text=${container?.textContent}`);
    expect(byTestId("quota-uploads-notice")?.textContent).toBe("ingestion.quota.uploadRefused");
    expect(byTestId("quota-uploads-notice-upgrade")).toBeNull();
  });
});
