import type { AccountStorageSummary } from "@space/shared/api";
import type { AutoScaleState } from "@space/shared/billingCheckout";
import type { BillingPeriod } from "@space/shared/storagePlans";
import type { ParrotImportQuotaFigures } from "./importReview";

export type ParrotImportQuotaReads = {
  storage: () => Promise<AccountStorageSummary>;
  /** What this device still has to upload from earlier imports; `note` says how it was counted, for the logs. */
  pending: () => Promise<{ bytes: number; note: string }>;
  billingPeriod: () => Promise<BillingPeriod | null | undefined>;
  autoScale: () => Promise<AutoScaleState | null>;
};

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * PAR-QUOTA-01: the figures an import is checked against, read now: the account's storage (once more when the first
 * read fails), what this device still has to upload from earlier imports, and the period the account pays by.
 * `storageError` is why the storage could not be read; null when it is the unfinished imports that could not be.
 */
export const readParrotImportQuota = async (
  reads: ParrotImportQuotaReads,
  log: (line: string) => void,
): Promise<{ ok: true; value: ParrotImportQuotaFigures } | { ok: false; storageError: unknown }> => {
  const storageOnce = (attempt: number) =>
    reads.storage().catch((error: unknown) => {
      log(`[import-quota] storage-fetch-failed attempt=${attempt}: ${reason(error)}`);
      throw error;
    });
  const [read, pending, billingPeriod, autoScale] = await Promise.all([
    storageOnce(1)
      .catch(() => storageOnce(2))
      .then(
        (storage) => ({ ok: true, storage }) as const,
        (error: unknown) => ({ ok: false, error }) as const,
      ),
    reads.pending().catch((error: unknown) => {
      log(`[import-quota] check-failed: the unfinished imports could not be read: ${reason(error)}`);
      return null;
    }),
    // Only picks the prices shown: an unreadable one never holds the import.
    reads.billingPeriod().then(
      (period): BillingPeriod => period ?? "monthly",
      (error: unknown): BillingPeriod => {
        log(`[import-quota] billing period unreadable, monthly shown: ${reason(error)}`);
        return "monthly";
      },
    ),
    reads.autoScale().catch((error: unknown) => {
      log(`[import-quota] automatic plan unreadable, checked as without it: ${reason(error)}`);
      return null;
    }),
  ]);
  if (!read.ok) return { ok: false, storageError: read.error };
  if (!pending) return { ok: false, storageError: null };
  const { storage } = read;
  log(
    `[import-quota] figures pendingBytes=${pending.bytes} ${pending.note} plan=${storage.plan} usedBytes=${storage.usedBytes} reservedBytes=${storage.reservedBytes} limitBytes=${storage.limitBytes ?? "unlimited"} autoScale=${autoScale ? (autoScale.declined ? "declined" : "on") : "off"}`,
  );
  return { ok: true, value: { storage, pendingLocalBytes: pending.bytes, billingPeriod, autoScale } };
};
