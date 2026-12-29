/**
 * The automatic plan (ACCT-SCALE-01) as a way out of an over-storage library (ACCT-OVER-01), switched on in place with
 * its period and consent boxes. Shown to an account with a saved card, since the automatic plan charges it; without one
 * the upgrade beside it starts a paid plan. Nothing shows until payments are open (`AutoPlanCard`).
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AutoPlanCard } from "@space/desktop-shell/components";
import { announcePlanChanged } from "@space/shared/billingCheckout";
import { isClientUiLanguage } from "@space/shared/i18n";
import { isPlanId } from "@space/shared/storagePlans";
import { getAccountStorage, getMe, type AccountStorageSummary } from "@/api";
import { useAuth } from "@/auth";
import { autoScaleApi, useBillingStatus } from "@/lib/planChange";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "over-quota" });

type OverQuotaAutoPlanProps = {
  /** The library fits again. */
  onFits: () => void;
  /** The saved card was refused: the upgrade window takes another one. */
  onPayOtherCard: () => void;
};

export function OverQuotaAutoPlan({ onFits, onPayOtherCard }: OverQuotaAutoPlanProps) {
  const { i18n } = useTranslation();
  const { user, token, setUser } = useAuth();
  const { billing, refresh } = useBillingStatus();
  const [storage, setStorage] = useState<AccountStorageSummary | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    getAccountStorage(token).then(
      (next) => {
        if (!cancelled) setStorage(next);
      },
      (error: unknown) => log.warn({ error: error instanceof Error ? error.message : String(error) }, "over-quota automatic plan: storage unavailable"),
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (!token || !storage || !isPlanId(storage.plan) || !billing?.subscription?.card) return null;

  const refreshAccount = async () => {
    announcePlanChanged();
    try {
      const [me, nextStorage] = await Promise.all([getMe(token), getAccountStorage(token), refresh()]);
      const access = me.access ?? me.user.access;
      log.info({ plan: nextStorage.plan, limitBytes: nextStorage.limitBytes, overQuota: access?.overQuota?.phase ?? null }, "over-quota automatic plan changed");
      setStorage(nextStorage);
      setUser({ ...me.user, access });
      if (!access?.overQuota) onFits();
    } catch (error) {
      log.warn({ error: error instanceof Error ? error.message : String(error) }, "over-quota automatic plan: account unreadable after the change");
    }
  };

  return (
    <AutoPlanCard
      language={isClientUiLanguage(i18n.language) ? i18n.language : "en"}
      testIdPrefix="over-quota"
      billing={billing}
      current={{ plan: storage.plan, addonCount: storage.storageAddonCount, billingPeriod: user?.access?.billingPeriod ?? null }}
      usedBytes={storage.usedBytes + storage.reservedBytes}
      referralBonusBytes={storage.referralBonusBytes ?? 0}
      api={autoScaleApi(token)}
      onChanged={refreshAccount}
      onPayOtherCard={onPayOtherCard}
    />
  );
}
