import { useCallback, useEffect, useState } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Spinner } from "@space/ui";
import { AutoPlanCard, PlanCards, PlanMoveDialog, PlanProfileDialog, opensPaymentWindow, planBookingText, planMoveStartsAt, type PlanPick } from "@space/desktop-shell/components";
import { planChangeLog, planResultText, planUnavailableText, useBridgePlanChange, type AccountSubscription } from "@space/desktop-shell/plan";
import { desktopLibraryMoves } from "@space/desktop-shell/start";
import {
  onPlanChanged,
  paymentPageLang,
  paymentsNotOpen,
  resolvePlanAction,
  type BillingStatus,
  type PaidPlanId,
  type PlanUnavailableReason,
} from "@space/shared/billingCheckout";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import type { ProfileStore } from "@space/shared/profileStore";
import { formatLocalizedStorage, planGbToBytes } from "@space/shared/format";
import { PLAN_CONFIG, isPlanId, type BillingPeriod } from "@space/shared/storagePlans";
import type { ParrotLanguage } from "../../shared/ipc";
import type { Translate } from "./i18n";
import { parrotPlan } from "./planChange";
import { parrotProfilesLog } from "./startApp";
import StorageUpgradeDialog from "./StorageUpgradeDialog";

/**
 * Parrot's plan screen (ACCT-PAY-14/16, ACCT-PLAN-01..04, 07/08/11/12): the plans and prices shared with Badger
 * (`PlanCards`). A choice paid now opens the shared upgrade window on that plan; one that costs nothing today (a
 * smaller plan, the other period, Free) takes a short confirmation, is booked for the next payment and shown with its
 * date. Keeping the current plan drops the booking, and a plan the library does not fit is refused with the amount to
 * remove. The session token stays in main: every call goes through `window.parrot`.
 */
type Props = {
  t: Translate;
  language: ParrotLanguage;
  /** Null without an account's profiles: a refusal for too many of them is then only said. */
  profileStore: ProfileStore | null;
  onClose: () => void;
};

/** What is open over the screen for a picked plan. */
type Step =
  | { kind: "pay"; pick: PlanPick & { plan: PaidPlanId } }
  | { kind: "move"; pick: PlanPick }
  | { kind: "profiles"; pick: PlanPick }
  | { kind: "prelaunch"; pick: PlanPick };

export default function Plans({ t, language, profileStore, onClose }: Props) {
  const [subscription, setSubscription] = useState<AccountSubscription | null>(null);
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  /** The period clicked here; until then the account's own, monthly when it has none (ACCT-PLAN-04). */
  const [chosenPeriod, setChosenPeriod] = useState<BillingPeriod | null>(null);
  const period = chosenPeriod ?? subscription?.billingPeriod ?? "monthly";
  const [scaleBlocks, setScaleBlocks] = useState(0);
  const [step, setStep] = useState<Step | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const planChange = useBridgePlanChange(parrotPlan);
  const [libraryMoves] = useState(() => desktopLibraryMoves(window.parrot));

  const refresh = useCallback(async () => {
    const [sub, status] = await Promise.all([window.parrot.getSubscription(), window.parrot.getBillingStatus()]);
    // A billing status that cannot be read offers nothing that may need payment (`billing_unknown`).
    setBilling(status.ok ? status.value : null);
    if (sub.ok) {
      setSubscription(sub.value);
      setScaleBlocks(sub.value.plan === "tier3" ? sub.value.storageAddonCount : 0);
    }
    setLoadFailed(!sub.ok);
    setLoaded(true);
    planChangeLog.info("billing-status", {
      provider: status.ok ? status.value.provider : null,
      checkoutAllowed: status.ok ? status.value.checkoutAllowed : null,
      checkoutBlockedReason: status.ok ? status.value.checkoutBlockedReason : null,
    });
  }, []);

  useEffect(() => {
    void refresh();
    return onPlanChanged(() => void refresh());
  }, [refresh]);

  const busy = planChange.state.phase === "working";
  const paidAction = resolvePlanAction("tier1", billing);
  /** Why paid plans are greyed, once above them (the server's `checkoutAllowed` / `checkoutBlockedReason`). */
  const paidUnavailable: PlanUnavailableReason | null = loaded && paidAction.kind === "unavailable" ? paidAction.reason : null;
  const freeUnavailable = !loaded || resolvePlanAction("free", billing).kind === "unavailable";

  /** The account's own plan as a pick, on its own period. */
  const currentPick = (): PlanPick | null =>
    subscription && isPlanId(subscription.plan)
      ? {
          plan: subscription.plan,
          addonCount: subscription.plan === "tier3" ? subscription.storageAddonCount : 0,
          billingPeriod: subscription.billingPeriod ?? period,
        }
      : null;

  /** Applies a change that takes no payment today; a paid one goes through the upgrade window. */
  const runChange = async (pick: PlanPick, reason: string) => {
    setMessage(null);
    planChangeLog.info("requested", { ...pick, reason, provider: billing?.provider ?? null });
    const result = await planChange.run(
      { ...pick, lang: paymentPageLang(language), consent: { acceptTerms: false, startNow: false } },
      billing,
    );
    planChangeLog.info("result", { plan: pick.plan, result });
    // Applied, booked, or a booking dropped: reload the plan and the booked change.
    if (result.kind === "changed" || result.kind === "endsAt" || result.kind === "booked" || result.kind === "bookingCancelled") {
      await refresh();
    }
    if (result.kind === "tooManyProfiles" && profileStore) return setStep({ kind: "profiles", pick });
    setStep(null);
    setMessage(planResultText(language, result));
  };

  const choose = (pick: PlanPick) => {
    const current = currentPick();
    if (!current) return;
    setMessage(null);
    // Before payments open a paid plan asks first (ACCT-PAY-07).
    const next: Step =
      pick.plan !== "free" && paymentsNotOpen(billing)
        ? { kind: "prelaunch", pick }
        : opensPaymentWindow(pick, current, billing)
          ? { kind: "pay", pick }
          : { kind: "move", pick };
    planChangeLog.info("picked", { ...pick, step: next.kind });
    setStep(next);
  };

  /**
   * Payments just opened (ACCT-PAY-07): pays the current plan on its own period. No paid period runs yet,
   * so the API takes a plain checkout of it and the first paid period starts the day of the payment.
   */
  const payNow = () => {
    const current = currentPick();
    if (current) choose(current);
  };

  /** Drops the booked change: the current plan chosen again (the server answers `booking_cancelled`). */
  const keepCurrent = async () => {
    const current = currentPick();
    if (current) await runChange(current, "keep-current");
  };

  const closePrelaunch = () => {
    planChangeLog.info("prelaunch-confirm.cancel", { plan: step?.pick.plan });
    setStep(null);
  };

  const paidUntil = subscription && subscription.plan !== "free" ? formatAccessDate(subscription.paidUntil, language) : null;
  // Payments just opened (ACCT-PAY-07): the plan is free until the deadline, never "paid until".
  const deadline = formatAccessDate(billing?.paymentDeadline ?? null, language);
  const canPayNow = deadline !== null && subscription !== null && subscription.plan !== "free";
  const currentTitle = subscription ? (isPlanId(subscription.plan) ? PLAN_CONFIG[subscription.plan].title : subscription.plan) : "";
  const currentYearly = (subscription?.billingPeriod ?? period) === "annual";
  const scheduled = subscription?.scheduledChange ?? null;
  const scheduledDate = scheduled ? formatAccessDate(scheduled.effectiveAt, language) : null;
  const holdDate = subscription?.renewalHold ? formatAccessDate(subscription.renewalHold.chargeAt, language) : null;
  const storage =
    subscription && subscription.storageLimitGb !== null
      ? {
          plan: subscription.plan,
          storageAddonCount: subscription.storageAddonCount,
          limitBytes: planGbToBytes(subscription.storageLimitGb + subscription.referralBonusGb),
          referralBonusBytes: planGbToBytes(subscription.referralBonusGb),
          usedBytes: planGbToBytes(subscription.storageUsedGb),
          reservedBytes: 0,
        }
      : null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60" data-testid="plan-screen">
      <div className="max-h-[90vh] w-full max-w-5xl space-y-4 overflow-y-auto rounded-xl bg-background p-6">
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-semibold text-muted-foreground">{t("plan.title")}</h1>
          <Button className="ml-auto" variant="ghost" size="sm" onClick={onClose} data-testid="plan-close">
            {t("plan.close")}
          </Button>
        </div>

        {!loaded && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner size="sm" /> {t("plan.loading")}
          </p>
        )}
        {loaded && loadFailed && <p className="text-sm text-destructive">{t("plan.loadError")}</p>}

        {/* ACCT-PLAN-14: an admin account has no plan and unlimited storage: no plans, prices or checkout. */}
        {subscription && subscription.storageLimitGb === null && (
          <div className="space-y-1 text-sm" data-testid="plan-current">
            <p data-testid="plan-unlimited">
              {t("plan.currentUnlimited", { used: formatLocalizedStorage(planGbToBytes(subscription.storageUsedGb), language) })}
            </p>
          </div>
        )}

        {subscription && storage && (
          <PlanCards
            app="parrot"
            language={language}
            testIdPrefix="plan"
            current={{
              plan: subscription.plan,
              addonCount: subscription.storageAddonCount,
              billingPeriod: subscription.billingPeriod,
              limitBytes: storage.limitBytes,
              referralBonusBytes: storage.referralBonusBytes,
              usedBytes: storage.usedBytes,
            }}
            period={period}
            onPeriod={setChosenPeriod}
            scaleBlocks={scaleBlocks}
            onScaleBlocks={setScaleBlocks}
            founder={billing?.founder === true}
            busy={busy}
            paidUnavailable={!loaded || paidUnavailable !== null}
            freeUnavailable={freeUnavailable}
            payLabel={deadline ? t("plan.payNow") : undefined}
            onChoose={choose}
          >
            <div className="space-y-2 text-sm empty:hidden" data-testid="plan-current">
              {deadline ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-muted-foreground" data-testid="plan-payment-deadline">
                    {t(currentYearly ? "plan.freeUntilYear" : "plan.freeUntilMonth", { date: deadline, plan: currentTitle })}
                  </p>
                  {canPayNow && (
                    <Button size="sm" disabled={busy} onClick={payNow} data-testid="plan-pay-now">
                      {t("plan.payNow")}
                    </Button>
                  )}
                </div>
              ) : (
                paidUntil && (
                  <p className="text-muted-foreground" data-testid="plan-paid-until">
                    {billing?.subscription?.cancelAtPeriodEnd ? t("plan.endsOn", { date: paidUntil }) : t("plan.paidUntil", { date: paidUntil })}
                  </p>
                )
              )}
              {scheduled && scheduledDate && (
                <div className="space-y-2 rounded-md bg-secondary p-3" data-testid="plan-scheduled-change" data-fits={scheduled.fits ? "true" : "false"}>
                  <p>{planBookingText(language, { plan: subscription.plan, addonCount: subscription.storageAddonCount }, scheduled)}</p>
                  {!scheduled.fits && (
                    <p className="text-destructive" data-testid="plan-scheduled-too-large">
                      {t("plan.scheduledTooLarge", { excess: formatLocalizedStorage(scheduled.excessBytes, language), date: scheduledDate })}
                    </p>
                  )}
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void keepCurrent()} data-testid="plan-cancel-booking">
                    {t("plan.keepCurrent")}
                  </Button>
                </div>
              )}
              {holdDate && (
                <p className="rounded-md bg-secondary p-3 text-destructive" data-testid="plan-renewal-hold">
                  {t("plan.renewalHold", { date: holdDate })}
                </p>
              )}
              {billing?.provider === "standin" && (
                <p className="text-muted-foreground" data-testid="plan-standin">
                  {t("plan.standin")}
                </p>
              )}
              {/* Launch without payments (ACCT-PAY-07): any plan is active at once and free until payments open. */}
              {billing?.provider === "prelaunch" &&
                (subscription.plan !== "free" ? (
                  <div className="space-y-1 text-muted-foreground" data-testid="plan-prelaunch">
                    <p>{t("plan.prelaunchNote.free", { plan: currentTitle })}</p>
                    <p>{t(currentYearly ? "plan.prelaunchNote.emailYear" : "plan.prelaunchNote.emailMonth")}</p>
                    <p>{t("plan.prelaunchNote.unpaid")}</p>
                  </div>
                ) : (
                  <p className="text-muted-foreground" data-testid="plan-prelaunch">
                    {t("plan.prelaunch")}
                  </p>
                ))}
              {paidUnavailable && (
                <p className="rounded-md bg-secondary p-3" data-testid="plan-unavailable" data-reason={paidUnavailable}>
                  {planUnavailableText(language, paidUnavailable)}
                </p>
              )}
              {message && (
                <p role="status" className="rounded-md bg-secondary p-3" data-testid="plan-message">
                  {message}
                </p>
              )}
            </div>
          </PlanCards>
        )}
        {subscription && storage && isPlanId(subscription.plan) && (
          <AutoPlanCard
            language={language}
            testIdPrefix="plan"
            billing={billing}
            current={{
              plan: subscription.plan,
              addonCount: subscription.plan === "tier3" ? subscription.storageAddonCount : 0,
              billingPeriod: subscription.billingPeriod,
            }}
            usedBytes={storage.usedBytes + storage.reservedBytes}
            referralBonusBytes={storage.referralBonusBytes}
            api={parrotPlan.autoScaleApi}
            onChanged={refresh}
            onPayOtherCard={choose}
          />
        )}
      </div>

      {step?.kind === "pay" && storage && (
        <StorageUpgradeDialog
          language={language}
          kind="song"
          items={[]}
          chosen={step.pick}
          storage={storage}
          pendingLocalBytes={0}
          billingPeriod={subscription?.billingPeriod ?? "monthly"}
          onPaid={() => void refresh()}
          onContinue={() => setStep(null)}
          onCancel={() => setStep(null)}
        />
      )}
      {step?.kind === "move" && subscription && (
        <PlanMoveDialog
          language={language}
          testIdPrefix="plan"
          pick={step.pick}
          current={{ plan: subscription.plan, addonCount: subscription.storageAddonCount }}
          founder={billing?.founder === true}
          startsAt={planMoveStartsAt(billing, subscription.paidUntil)}
          working={busy}
          onConfirm={() => void runChange(step.pick, "select")}
          onCancel={() => setStep(null)}
        />
      )}
      {step?.kind === "profiles" && profileStore && (
        <PlanProfileDialog
          language={language}
          testIdPrefix="plan"
          store={profileStore}
          deleteProfile={(profileId) => profileStore.deleteProfile(profileId, libraryMoves)}
          log={parrotProfilesLog}
          onDone={() => runChange(step.pick, "select")}
          onCancel={() => setStep(null)}
        />
      )}
      {step?.kind === "prelaunch" && (
        <Dialog open onOpenChange={(open) => !open && !busy && closePrelaunch()}>
          <DialogContent data-testid="plan-prelaunch-confirm">
            <DialogHeader>
              <DialogTitle>{t("plan.prelaunchConfirm.title")}</DialogTitle>
              <DialogDescription data-testid="plan-prelaunch-confirm-free">
                {t("plan.prelaunchConfirm.free", { plan: PLAN_CONFIG[step.pick.plan].title })}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p data-testid="plan-prelaunch-confirm-email">
                {t(step.pick.billingPeriod === "annual" ? "plan.prelaunchConfirm.emailYear" : "plan.prelaunchConfirm.emailMonth")}
                {billing?.founder === true ? ` ${t("plan.prelaunchConfirm.founder")}` : null}
              </p>
              <p data-testid="plan-prelaunch-confirm-unpaid">{t("plan.prelaunchConfirm.unpaid")}</p>
            </div>
            <DialogFooter>
              <Button variant="secondary" disabled={busy} onClick={closePrelaunch} data-testid="plan-prelaunch-confirm-cancel">
                {t("plan.prelaunchConfirm.cancel")}
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  planChangeLog.info("prelaunch-confirm.start", { ...step.pick });
                  void runChange(step.pick, "select");
                }}
                data-testid="plan-prelaunch-confirm-start"
              >
                {t("plan.prelaunchConfirm.confirm", { plan: PLAN_CONFIG[step.pick.plan].title })}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
