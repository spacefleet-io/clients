import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Sponsorship,
  getAccountStorage,
  getMe,
  getSponsorships,
  getSubscription,
  updateSettings,
} from "@/api";
import type { AccountStorageSummary, SubscriptionSummary } from "@space/shared/api";
import { formatAccessDate, resolveEffectiveAccess } from "@space/shared/effectiveAccess";
import { onPlanChanged, paymentPageLang, paymentsNotOpen, resolvePlanAction, type PaidPlanId, type PlanUnavailableReason } from "@space/shared/billingCheckout";
import { bucketRelativeTime, formatLocalizedStorage, formatLocalizedStorageUsage, planGbToBytes } from "@space/shared/format";
import { billingPageUrl } from "@space/shared/websiteLinks";
import { needsAbove1080pCheck, type Above1080pTitle } from "@space/shared/above1080p";
import { planSizeLabel } from "@/lib/sizeLabel";
import { useAuth } from "@/auth";
import { useOptionalLibraryActions } from "@/lib/libraryContext";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Switch,
} from "@space/ui";
import {
  AccountStorageCard,
  AutoPlanCard,
  PlanCards,
  PlanMoveDialog,
  PlanProfileDialog,
  opensPaymentWindow,
  planBookingText,
  planMoveStart,
  type PlanPick,
} from "@space/desktop-shell/components";
import { isClientUiLanguage } from "@space/shared";
import { newsOptInText } from "@space/legal";
import SettingListDialog from "../SettingListDialog";
import { Above1080pList } from "../Above1080pList";
import { BackToFreePanel } from "./BackToFreePanel";
import { SettingHint, SettingPanel, SettingRow } from "../kit";
import StorageUpgradeDialog from "@/components/StorageUpgradeDialog";
import { useProfileScreenDeps } from "@/components/profiles/profileScreenDeps";
import { FounderSettingsBadge } from "@/components/FounderNotice";
import { rendererLogger } from "@/logger";
import { getDesktopArtworkHealer } from "@/lib/artworkHeal";
import { PLAN_CONFIG, isPlanId, type BillingPeriod } from "@space/shared/storagePlans";
import {
  autoScaleApi,
  planChangeResultMessage,
  planUnavailableMessage,
  useAccountPlanChange,
  useBillingStatus,
} from "@/lib/planChange";

/** The plan, its storage and period, a booked change and a held renewal (ACCT-PLAN-07/08/11). */
type SubscriptionState = SubscriptionSummary;

/** What is open over the section for a picked plan. */
type PlanStep =
  | { kind: "pay"; pick: PlanPick & { plan: PaidPlanId } }
  | { kind: "move"; pick: PlanPick }
  | { kind: "profiles"; pick: PlanPick }
  | { kind: "prelaunch"; pick: PlanPick };

const logByTitleError = (error: unknown) =>
  rendererLogger.warn({ error: String(error) }, "[account] storage by title failed");

export default function AccountSection() {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language || "en";
  const { token, user, setUser } = useAuth();
  const profileDeps = useProfileScreenDeps();

  // ACCT-NEWS-01: the News switch shows the account's saved opt-in; a save in flight blocks a second one.
  const [newsSaving, setNewsSaving] = useState(false);
  const newsText = newsOptInText(i18n?.language);
  const saveNews = (newsOptIn: boolean) => {
    if (!token || newsSaving) return;
    setNewsSaving(true);
    updateSettings(token, { newsOptIn })
      .then((result) => {
        // Only `getMe` says whether uploads are blocked: keep what it last said.
        setUser({ ...result.user, uploadBlock: user?.uploadBlock });
        rendererLogger.info({ newsOptIn }, "[account] news opt-in saved");
      })
      .catch((error: unknown) => rendererLogger.warn({ error: String(error) }, "[account] news opt-in save failed"))
      .finally(() => setNewsSaving(false));
  };
  const [subscription, setSubscription] = useState<SubscriptionState | null>(null);
  const [chosenPeriod, setChosenPeriod] = useState<BillingPeriod | null>(null);
  // The account's own period until another is picked here; monthly for an account that has none (ACCT-PLAN-04).
  const billingPeriod = chosenPeriod ?? subscription?.billingPeriod ?? user?.access?.billingPeriod ?? "monthly";
  const [accountStorage, setAccountStorage] = useState<AccountStorageSummary | null>(null);
  const [sponsorCode, setSponsorCode] = useState<string | null>(null);
  const [sponsorships, setSponsorships] = useState<Sponsorship[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [planStep, setPlanStep] = useState<PlanStep | null>(null);
  /** The extra blocks shown on Scale. */
  const [scaleBlocks, setScaleBlocks] = useState(0);
  const [planMessage, setPlanMessage] = useState<string | null>(null);
  /** ACCT-PLAN-09: the videos above 1080p that stopped the last move down, shown under its message. */
  const [planAbove1080p, setPlanAbove1080p] = useState<Above1080pTitle[]>([]);
  const [checkingLibrary, setCheckingLibrary] = useState(false);
  const { billing, loaded: billingLoaded, refresh: refreshBilling } = useBillingStatus();
  /** Counts the plan changes made here, for the back-to-free panel to read its request again. */
  const [planRevision, setPlanRevision] = useState(0);
  const planChange = useAccountPlanChange();
  const planBusy = checkingLibrary || planChange.state.phase === "working";
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [sponsorshipsOpen, setSponsorshipsOpen] = useState(false);

  useEffect(() => {
    if (!token) return;
    let mounted = true;
    setLoading(true);
    setPageError(null);
    Promise.all([getSubscription(token), getSponsorships(token), getAccountStorage(token)])
      .then(([sub, sponsor, storage]) => {
        if (!mounted) return;
        setSubscription(sub);
        setAccountStorage(storage);
        setScaleBlocks(sub.storageAddonCount ?? 0);
        setSponsorCode(sponsor.sponsorCode);
        setSponsorships(sponsor.sponsorships);
      })
      .catch(() => {
        if (mounted) setPageError(t("account.loadError"));
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [t, token]);

  /** ACCT-PLAN-14: an admin account has no plan and unlimited storage: no plans, prices, billing or upgrade. */
  const unlimited = subscription?.storageLimitGb === null || accountStorage?.limitBytes === null;

  const planLabel = useMemo(() => {
    if (!subscription) return "";
    if (subscription.storageLimitGb === null) return t("account.subscription.adminUnlimited");
    const details = PLAN_CONFIG[subscription.plan as keyof typeof PLAN_CONFIG];
    return details
      ? `${t(`account.plans.${subscription.plan}.title`)} (${planSizeLabel(subscription.storageLimitGb, locale)})`
      : subscription.plan;
  }, [locale, subscription, t]);

  // Paid-until / unpaid state (#145). Evaluated at render, never polled.
  const effectiveAccess = resolveEffectiveAccess(subscription?.access ?? user?.access);
  const accessNotice = useMemo(() => {
    if (!effectiveAccess) return null;
    const lang = i18n?.language;
    if (effectiveAccess.state === "unpaid") {
      const date = formatAccessDate(effectiveAccess.wipeAt, lang);
      return date ? t("account.subscription.unpaidNotice", { date }) : t("account.subscription.unpaidNoticeNoDate");
    }
    // Payments just opened (ACCT-PAY-07): the plan is free until the deadline, never "paid until".
    const deadline = formatAccessDate(billing?.paymentDeadline ?? null, lang);
    if (deadline && subscription) {
      const year = (subscription.billingPeriod ?? effectiveAccess.billingPeriod) === "annual";
      return t(year ? "account.subscription.freeUntilYear" : "account.subscription.freeUntilMonth", {
        date: deadline,
        plan: t(`account.plans.${subscription.plan}.title`),
      });
    }
    const paidUntil = formatAccessDate(effectiveAccess.paidUntil, lang);
    if (effectiveAccess.state !== "paid" || !paidUntil) return null;
    // Back to free recorded under Stancer: the paid plan runs to the end of the period, then stops.
    return billing?.subscription?.cancelAtPeriodEnd
      ? t("account.subscription.endsOn", { date: paidUntil })
      : t("account.subscription.paidUntil", { date: paidUntil });
  }, [billing?.paymentDeadline, billing?.subscription?.cancelAtPeriodEnd, effectiveAccess, i18n?.language, subscription, t]);

  /** Why choosing a plan is not offered right now, if it is not (shown once, above the plans). */
  const plansUnavailableReason = useMemo((): PlanUnavailableReason | null => {
    if (!billingLoaded) return null;
    const action = resolvePlanAction("tier1", billing);
    return action.kind === "unavailable" ? action.reason : null;
  }, [billing, billingLoaded]);

  const formatRelativeBucket = (iso: string | null | undefined): string | null => {
    const bucket = bucketRelativeTime(iso);
    if (!bucket) return null;
    switch (bucket.unit) {
      case "just_now":
        return t("account.storage.relativeJustNow");
      case "seconds":
        return t("account.storage.relativeSeconds", { value: bucket.value });
      case "minutes":
        return t("account.storage.relativeMinutes", { value: bucket.value });
      case "hours":
        return t("account.storage.relativeHours", { value: bucket.value });
      case "days":
        return t("account.storage.relativeDays", { value: bucket.value });
    }
  };

  const refreshAccountStorage = async () => {
    if (!token) return;
    const next = await getAccountStorage(token).catch(() => null);
    if (next) setAccountStorage(next);
  };

  const recomputeStrings = useMemo(
    () => ({
      buttonLabel: t("account.storage.recompute"),
      buttonRunning: t("account.storage.recomputeRunning"),
      lastVerifiedLabel: (relative: string) => t("account.storage.lastVerified", { relative }),
      reclaimableHint: (bytes: string) => t("account.storage.reclaimableHint", { bytes }),
      confirmTitle: (count: number, bytes: string) => t("account.storage.confirmTitle", { count, bytes }),
      confirmAccept: t("account.storage.confirmAccept"),
      confirmCancel: t("account.storage.confirmCancel"),
      resultReclaimed: (bytes: string) => t("account.storage.resultReclaimed", { bytes }),
      resultAlreadyInSync: t("account.storage.resultAlreadyInSync"),
      resultFailed: t("account.storage.resultFailed"),
    }),
    [t]
  );

  /** Absent on a screen drawn without a library. */
  const library = useOptionalLibraryActions();
  /** STOR-USE-01: what each title takes. */
  const getStorageByTitle = library?.getStorageByTitle;
  const byTitle = useMemo(
    () => (getStorageByTitle ? { appId: "badger" as const, load: getStorageByTitle } : undefined),
    [getStorageByTitle]
  );

  const storageGcRun = window.sf?.storageGc?.run;
  const recomputeProps = useMemo(() => {
    if (!storageGcRun) return undefined;
    return {
      onDryRun: async () => {
        const result = await storageGcRun({ dryRun: true });
        return { orphanedKeys: result.orphanedKeys, reclaimedBytes: result.reclaimedBytes };
      },
      onConfirm: async () => {
        const result = await storageGcRun({ dryRun: false });
        return { reclaimedBytes: result.reclaimedBytes, deletedKeys: result.deletedKeys };
      },
      onComplete: () => {
        void refreshAccountStorage();
        // STOR-PLACE-09: after a clean-up, artwork a title still uses is checked and fetched back if gone.
        void getDesktopArtworkHealer()?.sweep();
      },
      relativeLastVerified: formatRelativeBucket(accountStorage?.lastReconciledAt),
      strings: recomputeStrings,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt only when the run, last check, strings or token change; the callbacks read fresh state
  }, [storageGcRun, accountStorage?.lastReconciledAt, recomputeStrings, token]);

  /** Reloads what a plan change touches (plan, storage, billing, access), so no restart is needed. */
  const refreshAfterPlanChange = async () => {
    if (!token) return;
    setPlanRevision((revision) => revision + 1);
    const [nextSub, nextStorage, me] = await Promise.all([
      getSubscription(token),
      getAccountStorage(token),
      getMe(token),
      refreshBilling(),
    ]);
    setUser({ ...me.user, access: me.access ?? me.user.access });
    setSubscription(nextSub);
    setAccountStorage(nextStorage);
    setScaleBlocks(nextSub.storageAddonCount ?? 0);
  };

  /**
   * ACCT-PLAN-09: whether a move down may go on. It stops, with the list, while the library holds videos above 1080p, and
   * stops too when the library cannot be read. The check stays on this computer: this move sends the server nothing about quality.
   */
  const clearedAbove1080p = async (plan: string): Promise<boolean> => {
    setCheckingLibrary(true);
    try {
      if (!library) throw new Error("no library");
      const titles = await library.getTitlesAbove1080p();
      rendererLogger.info({ scope: "account-section", plan, above1080p: titles.length }, "plan-change.above-1080p");
      if (titles.length === 0) return true;
      setPlanAbove1080p(titles);
      setPlanMessage(t("account.above1080p.refused", { plan: t(`account.plans.${plan}.title`) }));
    } catch (err) {
      rendererLogger.warn(
        { scope: "account-section", plan, err: err instanceof Error ? err.message : String(err) },
        "plan-change.above-1080p-unreadable"
      );
      setPlanMessage(t("account.above1080p.unreadable", { plan: t(`account.plans.${plan}.title`) }));
    } finally {
      setCheckingLibrary(false);
    }
    return false;
  };

  /** Reloads after a change that went through; a failed reload leaves the change done and the old figures shown. */
  const refreshAfterDone = () =>
    refreshAfterPlanChange().catch((err: unknown) =>
      rendererLogger.warn(
        { scope: "account-section", err: err instanceof Error ? err.message : String(err) },
        "plan-change.refresh-failed"
      )
    );
  // Every render: the reload must use the current session's figures.
  useEffect(() => onPlanChanged(() => void refreshAfterDone()));

  /**
   * Applies a change that takes no payment today (ACCT-PLAN-07/08): the stand-in provider and the launch without
   * payments apply it, Stancer books it for the next payment, and a plan the library does not fit is refused with the
   * amount to remove. A paid one goes through the upgrade window.
   */
  const runPlanChange = async (pick: PlanPick, reason: string) => {
    if (!token || !subscription) return;
    setPlanMessage(null);
    setPlanAbove1080p([]);
    rendererLogger.info({ scope: "account-section", ...pick, reason, provider: billing?.provider ?? null }, "plan-change.requested");
    const result = await planChange.run(
      { ...pick, lang: paymentPageLang(i18n?.language), consent: { acceptTerms: false, startNow: false } },
      billing
    );
    rendererLogger.info({ scope: "account-section", plan: pick.plan, result }, "plan-change.result");
    // Applied, booked, or a booking dropped: reload the account's figures and the booked change.
    if (result.kind === "changed" || result.kind === "endsAt" || result.kind === "booked" || result.kind === "bookingCancelled") {
      await refreshAfterDone();
    }
    if (result.kind === "tooManyProfiles") return setPlanStep({ kind: "profiles", pick });
    setPlanStep(null);
    setPlanMessage(planChangeResultMessage(t, result, i18n?.language));
  };

  /** The account's own plan as a pick, on its own period. */
  const currentPick = (): PlanPick | null =>
    subscription && isPlanId(subscription.plan)
      ? {
          plan: subscription.plan,
          addonCount: subscription.plan === "tier3" ? subscription.storageAddonCount : 0,
          billingPeriod: subscription.billingPeriod ?? billingPeriod,
        }
      : null;

  const choosePlan = async (pick: PlanPick) => {
    const current = currentPick();
    if (!current) return;
    setPlanMessage(null);
    setPlanAbove1080p([]);
    // Before anything is agreed or paid: a plan limited to 1080p is refused while the library holds more (ACCT-PLAN-09).
    if (needsAbove1080pCheck(current.plan, pick.plan) && !(await clearedAbove1080p(pick.plan))) return;
    // Before payments open a paid plan asks first (ACCT-PAY-07).
    const next: PlanStep =
      pick.plan !== "free" && paymentsNotOpen(billing)
        ? { kind: "prelaunch", pick }
        : opensPaymentWindow(pick, current, billing)
          ? { kind: "pay", pick }
          : { kind: "move", pick };
    rendererLogger.info({ scope: "account-section", ...pick, step: next.kind }, "plan-change.picked");
    setPlanStep(next);
  };

  /** Drops the booked change: the current plan chosen again (the server answers `booking_cancelled`). */
  const keepCurrentPlan = async () => {
    const current = currentPick();
    if (current) await runPlanChange(current, "keep-current");
  };

  const closePrelaunch = () => {
    rendererLogger.info({ scope: "account-section", plan: planStep?.pick.plan }, "prelaunch-confirm.cancel");
    setPlanStep(null);
  };

  const scheduledChange = subscription?.scheduledChange ?? null;
  const scheduledDate = scheduledChange ? formatAccessDate(scheduledChange.effectiveAt, i18n?.language) : null;
  const renewalHoldDate = subscription?.renewalHold ? formatAccessDate(subscription.renewalHold.chargeAt, i18n?.language) : null;

  const language = isClientUiLanguage(locale) ? locale : "en";
  const founder = billing?.founder === true;
  // An unpaid account pays its current plan again; once payments open, so does one that held it for free (ACCT-PAY-07).
  const payLabel = billing?.paymentDeadline
    ? t("account.subscription.payNow")
    : effectiveAccess?.state === "unpaid"
      ? t("account.subscription.renew")
      : undefined;
  // ACCT-REF-02: paying referred friends add space on top of the plan.
  const shownLimitGb = (subscription?.storageLimitGb ?? 0) + (subscription?.referralBonusGb ?? 0);
  const planStorage =
    subscription && subscription.storageLimitGb !== null
      ? {
          plan: subscription.plan,
          storageAddonCount: subscription.storageAddonCount,
          limitBytes: accountStorage?.limitBytes ?? planGbToBytes(shownLimitGb),
          referralBonusBytes: accountStorage?.referralBonusBytes ?? planGbToBytes(subscription.referralBonusGb ?? 0),
          usedBytes: accountStorage?.usedBytes ?? planGbToBytes(subscription.storageUsedGb),
          reservedBytes: accountStorage?.reservedBytes ?? 0,
        }
      : null;

  const copyCode = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyMessage(t("account.twoFactor.messages.copySuccess"));
    } catch {
      setCopyMessage(t("account.twoFactor.messages.copyFail"));
    }
  };

  return (
    <div className="space-y-4">
      {pageError ? (
        <SettingPanel tone="danger">
          <div className="font-semibold text-destructive">{t("account.loadErrorTitle")}</div>
          <SettingHint>{pageError}</SettingHint>
        </SettingPanel>
      ) : null}

      {token && billing?.provider === "stancer" ? (
        <BackToFreePanel
          token={token}
          getTitlesAbove1080p={library?.getTitlesAbove1080p}
          revision={planRevision}
          onFinished={refreshAfterPlanChange}
          profiles={{ language, store: profileDeps.store, deleteProfile: profileDeps.deleteProfile, log: profileDeps.log }}
        />
      ) : null}

      {/* Subscription */}
      <SettingPanel>
        <div className="space-y-1">
          <div className="font-semibold">{t("account.subscription.title")}</div>
          <SettingHint>{t("account.subscription.subtitle")}</SettingHint>
          {/* WAIT-FOUND-04: "Founder 🎫 · since the waitlist, {date}" for a founder. */}
          <FounderSettingsBadge />
        </div>

        {plansUnavailableReason && !unlimited ? (
          <div
            data-testid="account-plans-unavailable"
            data-reason={plansUnavailableReason}
            className="mt-3 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground"
          >
            {planUnavailableMessage(t, plansUnavailableReason)}
          </div>
        ) : null}

        {/* Launch without payments (ACCT-PAY-07): any plan is active at once and free until payments open. */}
        {paymentsNotOpen(billing) && !unlimited ? (
          subscription && subscription.plan !== "free" ? (
            <div
              data-testid="account-payments-not-open"
              className="mt-3 space-y-1 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground"
            >
              <p>{t("account.subscription.prelaunchNote.free", { plan: t(`account.plans.${subscription.plan}.title`) })}</p>
              <p>
                {t(
                  (subscription.billingPeriod ?? billingPeriod) === "annual"
                    ? "account.subscription.prelaunchNote.emailYear"
                    : "account.subscription.prelaunchNote.emailMonth"
                )}
              </p>
              <p>{t("account.subscription.prelaunchNote.unpaid")}</p>
            </div>
          ) : (
            <div
              data-testid="account-payments-not-open"
              className="mt-3 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground"
            >
              {t("account.subscription.paymentsNotOpen")}
            </div>
          )
        ) : null}

        {loading || !subscription ? (
          <div className="mt-4 text-sm text-muted-foreground">{t("account.subscription.loading")}</div>
        ) : (
          <div className="mt-4 space-y-6">
            {unlimited || !planStorage ? null : (
              <PlanCards
                app="badger"
                language={language}
                testIdPrefix="account-plan"
                current={{
                  plan: subscription.plan,
                  addonCount: subscription.storageAddonCount,
                  billingPeriod: subscription.billingPeriod ?? null,
                  limitBytes: planStorage.limitBytes,
                  referralBonusBytes: planStorage.referralBonusBytes,
                  usedBytes: planStorage.usedBytes,
                }}
                period={billingPeriod}
                onPeriod={setChosenPeriod}
                scaleBlocks={scaleBlocks}
                onScaleBlocks={setScaleBlocks}
                founder={founder}
                busy={planBusy}
                paidUnavailable={!billingLoaded || plansUnavailableReason !== null}
                freeUnavailable={!billingLoaded || resolvePlanAction("free", billing).kind === "unavailable"}
                payLabel={payLabel}
                onChoose={(pick) => void choosePlan(pick)}
              />
            )}

            {token && isPlanId(subscription.plan) && !unlimited && planStorage ? (
              <AutoPlanCard
                language={language}
                testIdPrefix="account-plan"
                billing={billing}
                current={{
                  plan: subscription.plan,
                  addonCount: subscription.plan === "tier3" ? subscription.storageAddonCount : 0,
                  billingPeriod: subscription.billingPeriod ?? null,
                }}
                usedBytes={planStorage.usedBytes + planStorage.reservedBytes}
                referralBonusBytes={planStorage.referralBonusBytes}
                api={autoScaleApi(token, library?.getTitlesAbove1080p)}
                onChanged={refreshAfterPlanChange}
                onPayOtherCard={(pick) => void choosePlan(pick)}
              />
            ) : null}

            {planMessage ? (
              <div data-testid="account-plan-message" className="text-sm text-muted-foreground">
                {planMessage}
              </div>
            ) : null}
            {planAbove1080p.length > 0 ? <Above1080pList titles={planAbove1080p} /> : null}

            <div className="rounded-xl border border-border bg-muted/10 p-4">
              <div className="text-sm font-semibold">{t("account.subscription.currentPlan")}</div>
              <SettingHint>{unlimited ? t("account.subscription.adminUnlimited") : planLabel}</SettingHint>
              {accessNotice && !unlimited ? (
                <div
                  data-testid="account-access-notice"
                  data-access-state={effectiveAccess?.state}
                  className={
                    effectiveAccess?.state === "unpaid"
                      ? "mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
                      : "mt-2 text-xs text-muted-foreground"
                  }
                >
                  {accessNotice}
                </div>
              ) : null}
              {scheduledChange && scheduledDate && !unlimited ? (
                <div
                  data-testid="account-scheduled-change"
                  data-fits={scheduledChange.fits ? "true" : "false"}
                  className="mt-2 space-y-2 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs"
                >
                  <div>
                    {planBookingText(language, { plan: subscription.plan, addonCount: subscription.storageAddonCount }, scheduledChange)}
                  </div>
                  {!scheduledChange.fits ? (
                    <div data-testid="account-scheduled-too-large" className="text-amber-200">
                      {t("account.subscription.scheduledTooLarge", {
                        excess: formatLocalizedStorage(scheduledChange.excessBytes, locale),
                        date: scheduledDate,
                      })}
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    data-testid="account-cancel-booking"
                    disabled={planBusy}
                    onClick={() => void keepCurrentPlan()}
                  >
                    {t("account.subscription.keepCurrentPlan")}
                  </Button>
                </div>
              ) : null}
              {renewalHoldDate && !unlimited ? (
                <div
                  data-testid="account-renewal-hold"
                  className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
                >
                  {t("account.subscription.renewalHold", { date: renewalHoldDate })}
                </div>
              ) : null}
              <div className="mt-3">
                {accountStorage ? (
                  <AccountStorageCard
                    data={accountStorage}
                    locale={locale}
                    upgradeLabel={t("lab.errors.upgradePlan")}
                    unlimitedLabel={t("account.subscription.adminUnlimited")}
                    recompute={recomputeProps}
                    byTitle={byTitle}
                    onByTitleError={logByTitleError}
                  />
                ) : subscription.storageLimitGb === null ? (
                  <div className="text-xs text-muted-foreground" data-testid="account-storage-used-unlimited">
                    {t("account.subscription.usedUnlimited", { used: formatLocalizedStorage(planGbToBytes(subscription.storageUsedGb), locale) })}
                  </div>
                ) : (
                  <>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary"
                        style={{
                          width: `${Math.min(
                            100,
                            shownLimitGb === 0 ? 0 : (subscription.storageUsedGb / shownLimitGb) * 100
                          )}%`,
                        }}
                      />
                    </div>
                    <div className="mt-2 text-xs text-muted-foreground">
                      {t(
                        "account.subscription.used",
                        formatLocalizedStorageUsage(planGbToBytes(subscription.storageUsedGb), planGbToBytes(shownLimitGb), locale),
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Launch without payments (ACCT-PAY-07): a paid plan is free until payments open; say so before applying it. */}
        {planStep?.kind === "prelaunch" ? (
          <Dialog open onOpenChange={(open) => !open && !planBusy && closePrelaunch()}>
            <DialogContent data-testid="account-prelaunch-confirm">
              <DialogHeader>
                <DialogTitle>{t("account.subscription.prelaunchConfirm.title")}</DialogTitle>
                <DialogDescription data-testid="account-prelaunch-confirm-free">
                  {t("account.subscription.prelaunchConfirm.free", { plan: PLAN_CONFIG[planStep.pick.plan].title })}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p data-testid="account-prelaunch-confirm-email">
                  {t(
                    planStep.pick.billingPeriod === "annual"
                      ? "account.subscription.prelaunchConfirm.emailYear"
                      : "account.subscription.prelaunchConfirm.emailMonth"
                  )}
                  {founder ? ` ${t("account.subscription.prelaunchConfirm.founder")}` : null}
                </p>
                <p data-testid="account-prelaunch-confirm-unpaid">{t("account.subscription.prelaunchConfirm.unpaid")}</p>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={planBusy}
                  data-testid="account-prelaunch-confirm-cancel"
                  onClick={closePrelaunch}
                >
                  {t("account.subscription.prelaunchConfirm.cancel")}
                </Button>
                <Button
                  type="button"
                  disabled={planBusy}
                  data-testid="account-prelaunch-confirm-start"
                  onClick={() => {
                    rendererLogger.info({ scope: "account-section", ...planStep.pick }, "prelaunch-confirm.start");
                    void runPlanChange(planStep.pick, "select");
                  }}
                >
                  {t("account.subscription.prelaunchConfirm.confirm", { plan: PLAN_CONFIG[planStep.pick.plan].title })}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
        {planStep?.kind === "pay" && planStorage ? (
          <StorageUpgradeDialog
            kind="film"
            items={[]}
            chosen={planStep.pick}
            storage={planStorage}
            pendingLocalBytes={0}
            onPaid={() => void refreshAfterDone()}
            onContinue={() => setPlanStep(null)}
            onCancel={() => setPlanStep(null)}
          />
        ) : null}
        {planStep?.kind === "move" && subscription ? (
          <PlanMoveDialog
            language={language}
            testIdPrefix="account-plan"
            pick={planStep.pick}
            current={{ plan: subscription.plan, addonCount: subscription.storageAddonCount }}
            founder={founder}
            {...planMoveStart(planStep.pick, billing, effectiveAccess?.paidUntil)}
            working={planBusy}
            onConfirm={() => void runPlanChange(planStep.pick, "select")}
            onCancel={() => setPlanStep(null)}
          />
        ) : null}
        {planStep?.kind === "profiles" ? (
          <PlanProfileDialog
            language={language}
            testIdPrefix="account-plan"
            store={profileDeps.store}
            deleteProfile={profileDeps.deleteProfile}
            log={profileDeps.log}
            onDone={() => runPlanChange(planStep.pick, "select")}
            onCancel={() => setPlanStep(null)}
          />
        ) : null}
      </SettingPanel>

      {/* News emails (ACCT-NEWS-01) */}
      <SettingPanel className="p-0">
        <SettingRow
          title={newsText.news}
          description={newsText.newsHint}
          control={
            <Switch
              aria-label={newsText.news}
              data-testid="account-news-switch"
              checked={user?.newsOptIn === true}
              disabled={!token || newsSaving}
              onCheckedChange={saveNews}
            />
          }
        />
      </SettingPanel>

      {/* Sponsorships */}
      <SettingPanel>
        <div className="space-y-1">
          <div className="font-semibold">{t("account.sponsorships.title")}</div>
          <SettingHint>{t("account.sponsorships.subtitle")}</SettingHint>
        </div>
        {loading ? (
          <div className="mt-4 text-sm text-muted-foreground">{t("account.sponsorships.loading")}</div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/10 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-sm font-semibold">{t("account.sponsorships.yourCode")}</div>
                <div className="text-sm text-muted-foreground">{sponsorCode ?? "—"}</div>
              </div>
              <Button type="button" variant="secondary" onClick={() => void copyCode(sponsorCode ?? "")} disabled={!sponsorCode}>
                {t("account.common.copy")}
              </Button>
            </div>
            {copyMessage ? <SettingHint>{copyMessage}</SettingHint> : null}
            {sponsorships.length === 0 ? (
              <div className="text-sm text-muted-foreground">{t("account.sponsorships.empty")}</div>
            ) : (
              <>
                <SettingRow
                  className="p-0"
                  title={t("account.sponsorships.summary", {
                    count: sponsorships.length,
                    validated: sponsorships.filter((entry) => entry.status === "validated").length,
                  })}
                  control={
                    <Button type="button" variant="secondary" size="sm" onClick={() => setSponsorshipsOpen(true)}>
                      {t("account.sponsorships.viewAll")}
                    </Button>
                  }
                />
                <SettingListDialog
                  open={sponsorshipsOpen}
                  onOpenChange={setSponsorshipsOpen}
                  title={t("account.sponsorships.title")}
                  description={t("account.sponsorships.subtitle")}
                  testId="sponsorships-dialog"
                >
                  {sponsorships.map((s) => (
                    <div key={s.id} className="rounded-xl border border-border bg-card p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold">{s.referredEmailMasked}</div>
                          <div className="text-xs text-muted-foreground">
                            {t("account.sponsorships.eligibleAt", { date: new Date(s.eligibleAt).toLocaleDateString(i18n?.language) })}
                          </div>
                        </div>
                        <span
                          className={[
                            "rounded-full px-3 py-1 text-xs",
                            s.status === "validated" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                          ].join(" ")}
                        >
                          {s.status === "validated"
                            ? t("account.sponsorships.validated")
                            : t("account.sponsorships.pending", { days: s.daysRemaining })}
                        </span>
                      </div>
                    </div>
                  ))}
                </SettingListDialog>
              </>
            )}
          </div>
        )}
      </SettingPanel>

      {/* Billing */}
      <SettingPanel>
        <div className="space-y-1">
          <div className="font-semibold">{t("account.billing.title")}</div>
          <SettingHint>{t("account.billing.subtitle")}</SettingHint>
        </div>
        <Button
          className="mt-3"
          size="sm"
          variant="secondary"
          data-testid="account-billing-website"
          onClick={() => {
            const url = billingPageUrl(i18n.language);
            rendererLogger.info({ scope: "account-section", url }, "billing-website.open");
            window.open(url, "_blank", "noopener,noreferrer");
          }}
        >
          {t("account.billing.open")}
        </Button>
      </SettingPanel>
    </div>
  );
}
