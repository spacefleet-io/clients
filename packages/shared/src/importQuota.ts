/**
 * Will this import fit in the account's storage? (spec INGS-QUOTA-01, INGS-QUOTA-02)
 *
 * Pure and shared by every desktop app that imports (Badger, Parrot): the app says how many
 * bytes each item it is about to add takes and how much this computer still has to upload,
 * this module answers how much space is left, whether the import fits, how full the account
 * would be afterwards, and which plan to offer. Nothing here talks to the server.
 *
 * An account on the automatic plan (ACCT-SCALE-01) is checked too, but its plan moves instead of
 * the user being asked (`autoScaleTakesImport` in `billingCheckout`).
 */
import type { AccountStorageSummary } from "./api";
import {
  isPlanId,
  nextPlanUp,
  planLimitBytes,
  planMonthlyPrice,
  smallestPlanFitting,
  type BillingPeriod,
  type PlanChoice,
} from "./storagePlans";

/** INGS-QUOTA-02: the offer shows once the account would be MORE than 90% full. */
export const QUOTA_HIGH_USAGE_RATIO = 0.9;

export type PlanOffer = PlanChoice & {
  limitBytes: number;
  /** Per month in `billingPeriod` (annual = yearly price / 12), in EUR. */
  monthlyPrice: number;
  billingPeriod: BillingPeriod;
};

export type ImportQuotaInput = {
  /** Bytes each item would add, in the order the user sees them. */
  items: Array<{ id: string; bytes: number }>;
  storage: Pick<AccountStorageSummary, "plan" | "storageAddonCount" | "limitBytes" | "referralBonusBytes" | "usedBytes" | "reservedBytes">;
  /** Bytes this computer's unfinished imports still have to upload (the server does not count them yet). */
  pendingLocalBytes: number;
  billingPeriod: BillingPeriod;
};

export type ImportQuotaVerdict = "fits" | "high-usage" | "does-not-fit";

export type ImportQuotaResult = {
  verdict: ImportQuotaVerdict;
  neededBytes: number;
  /** limit − stored − being uploaded − still to upload from this computer; never below 0. `Infinity` when unlimited. */
  spaceLeftBytes: number;
  /** Space left once this import is stored (negative when it does not fit). */
  spaceLeftAfterBytes: number;
  /** How full the account would be after this import (1 = full). */
  usageRatioAfter: number;
  /** INGS-QUOTA-01: the smallest plan holding the library plus this import. */
  smallestFittingPlan: PlanOffer | null;
  /** INGS-QUOTA-02: the next plan up from the current one. */
  nextPlan: PlanOffer | null;
};

/** `limitBytes` is what the account would hold on the plan: its size plus the referral space it keeps (ACCT-REF-02). */
const toOffer = (choice: PlanChoice | null, billingPeriod: BillingPeriod, referralBonusBytes: number): PlanOffer | null =>
  choice
    ? {
        ...choice,
        limitBytes: planLimitBytes(choice) + referralBonusBytes,
        monthlyPrice: planMonthlyPrice(choice, billingPeriod),
        billingPeriod,
      }
    : null;

/** The storage warning to show: never one for an unlimited (admin) account (ACCT-PLAN-14). */
export const storageWarningLevel = (
  storage: Pick<AccountStorageSummary, "limitBytes" | "warningLevel">,
): AccountStorageSummary["warningLevel"] => (storage.limitBytes === null ? "ok" : storage.warningLevel);

export const evaluateImportQuota = ({ items, storage, pendingLocalBytes, billingPeriod }: ImportQuotaInput): ImportQuotaResult => {
  const neededBytes = items.reduce((sum, item) => sum + Math.max(0, item.bytes), 0);
  // ACCT-PLAN-14: an admin account (no limit) fits any import and is never offered a plan.
  if (storage.limitBytes === null) {
    return {
      verdict: "fits",
      neededBytes,
      spaceLeftBytes: Number.POSITIVE_INFINITY,
      spaceLeftAfterBytes: Number.POSITIVE_INFINITY,
      usageRatioAfter: 0,
      smallestFittingPlan: null,
      nextPlan: null,
    };
  }
  const limitBytes = storage.limitBytes;
  const bonus = storage.referralBonusBytes ?? 0;
  const committedBytes = storage.usedBytes + storage.reservedBytes + Math.max(0, pendingLocalBytes);
  const spaceLeftBytes = Math.max(0, limitBytes - committedBytes);
  const spaceLeftAfterBytes = limitBytes - committedBytes - neededBytes;
  const usageRatioAfter = limitBytes > 0 ? (committedBytes + neededBytes) / limitBytes : 1;
  const fits = neededBytes <= limitBytes - committedBytes;
  const verdict: ImportQuotaVerdict = !fits
    ? "does-not-fit"
    : usageRatioAfter > QUOTA_HIGH_USAGE_RATIO
      ? "high-usage"
      : "fits";
  const current: PlanChoice = {
    plan: isPlanId(storage.plan) ? storage.plan : "free",
    addonCount: storage.plan === "tier3" ? Math.max(0, storage.storageAddonCount ?? 0) : 0,
  };
  return {
    verdict,
    neededBytes,
    spaceLeftBytes,
    spaceLeftAfterBytes,
    usageRatioAfter,
    smallestFittingPlan: toOffer(smallestPlanFitting(committedBytes + neededBytes - bonus, current), billingPeriod, bonus),
    nextPlan: toOffer(nextPlanUp(current), billingPeriod, bonus),
  };
};
