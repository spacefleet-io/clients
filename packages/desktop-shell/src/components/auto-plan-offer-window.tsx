import { Fragment, useEffect, useRef, useState } from "react";
import { CheckoutConsentBoxes, NO_CHECKOUT_CONSENT } from "@space/legal/components";
import { cn } from "@space/ui";
import { announcePlanChanged, autoScaleAvailable, type AutoScaleApi, type BillingStatus } from "@space/shared/billingCheckout";
import { formatLocalizedStorage, getStorageUnitBase, storageUnitName } from "@space/shared/format";
import type { AccountStorageSummary } from "@space/shared/api";
import type { ClientUiLanguage } from "@space/shared/i18n";
import {
  PLAN_CONFIG,
  cheapestFittingPlan,
  isPlanId,
  nextPlanUp,
  planLimitBytes,
  planMonthlyPrice,
  planYearlyPrice,
  type BillingPeriod,
  type PlanChoice,
} from "@space/shared/storagePlans";
import { LEGAL_WEBSITE } from "@space/shared/websiteLinks";
import { autoPlanOfferText } from "./auto-plan-offer-strings";
import { autoPlanText } from "./auto-plan-strings";
import { storageUpgradeText } from "./storage-upgrade-strings";
import { MainButton, SecondButton, UpgradeWindowFrame } from "./upgrade-window-frame";

export type AutoPlanOfferUsage = {
  storage: Pick<AccountStorageSummary, "plan" | "storageAddonCount" | "referralBonusBytes" | "usedBytes" | "reservedBytes">;
  /** What this computer still has to upload. */
  pendingLocalBytes: number;
  billingPeriod: BillingPeriod;
};

export type AutoPlanOfferWindowProps = {
  app: "badger" | "parrot";
  language: ClientUiLanguage;
  /** The one title being uploaded; null when there are several. */
  uploading: string | null;
  readBilling: () => Promise<BillingStatus>;
  readUsage: () => Promise<AutoPlanOfferUsage>;
  /** The server answers true once per account. */
  claimOffer: () => Promise<{ offer: boolean }>;
  api: AutoScaleApi;
  /** Also called when there is nothing to offer. */
  onClose: () => void;
};

type Offer = { current: PlanChoice; usedBytes: number; referralBonusBytes: number; billingPeriod: BillingPeriod; founder: boolean };
type Step = { size: string; fill: number; choice: PlanChoice };

/** Three sizes around the account's own: today, past its plan, and back between the two. */
const offerSteps = ({ usedBytes, referralBonusBytes, billingPeriod, current }: Offer, language: ClientUiLanguage): [Step, Step, Step] => {
  // Whole GB as this computer counts them, like today's figure beside them (STOR-UNIT-01).
  const gbBytes = getStorageUnitBase() ** 3;
  const sizeOn = (choice: PlanChoice) => planLimitBytes(choice) + referralBonusBytes;
  const currentGb = sizeOn(current) / gbBytes;
  const usedGb = usedBytes / gbBytes;
  const example = (gb: number): Step => {
    const choice = cheapestFittingPlan(gb * gbBytes - referralBonusBytes, billingPeriod);
    return { size: `${gb} ${storageUnitName("GB", language)}`, fill: (gb * gbBytes) / sizeOn(choice), choice };
  };
  const upGb = currentGb + Math.min(currentGb * 0.5, (sizeOn(nextPlanUp(current)) / gbBytes - currentGb) / 2);
  const downGb = Math.min(usedGb * 1.9, usedGb + Math.max(0, currentGb - usedGb) / 2);
  return [
    { size: formatLocalizedStorage(usedBytes, language), fill: usedBytes / sizeOn(current), choice: current },
    example(Math.round(upGb)),
    example(Math.max(1, Math.round(downGb))),
  ];
};

/**
 * ACCT-SCALE-02: the automatic plan, suggested once the first import on a paid plan is under way. Renders nothing until
 * the account proves eligible, and asks the server last, so that a failed read does not use up the only offer.
 */
export const AutoPlanOfferWindow = ({ app, language, uploading, readBilling, readUsage, claimOffer, api, onClose }: AutoPlanOfferWindowProps) => {
  const text = autoPlanOfferText(language);
  const autoText = autoPlanText(language);
  const upgradeText = storageUpgradeText(language);
  const [shown, setShown] = useState<Offer | null>(null);
  const [consent, setConsent] = useState(NO_CHECKOUT_CONSENT);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const first = useRef({ readBilling, readUsage, claimOffer, onClose });
  const asked = useRef(false);

  useEffect(() => {
    // One claim per mount, StrictMode's second effect included: the server says yes only once.
    if (asked.current) return;
    asked.current = true;
    const { readBilling, readUsage, claimOffer, onClose } = first.current;
    const skip = (reason: string) => {
      console.info("[auto-plan] offer skipped", { app, reason });
      onClose();
    };
    const check = async () => {
      const billing = await readBilling();
      if (!autoScaleAvailable(billing)) return skip("not-offered");
      if (billing.autoScale) return skip("already-on");
      if (!billing.subscription?.card) return skip("no-saved-card");
      const { storage, pendingLocalBytes, billingPeriod } = await readUsage();
      if (!isPlanId(storage.plan) || storage.plan === "free") return skip("no-paid-plan");
      if (!(await claimOffer()).offer) return skip("not-due");
      const offer: Offer = {
        current: { plan: storage.plan, addonCount: storage.storageAddonCount },
        usedBytes: storage.usedBytes + storage.reservedBytes + pendingLocalBytes,
        referralBonusBytes: storage.referralBonusBytes ?? 0,
        billingPeriod,
        founder: billing.founder,
      };
      console.info("[auto-plan] offer shown", { app, ...offer });
      setShown(offer);
    };
    check().catch((error: unknown) => skip(error instanceof Error ? error.message : String(error)));
  }, [app]);

  if (!shown) return null;

  const { billingPeriod, founder } = shown;
  const yearly = billingPeriod === "annual";
  const money = new Intl.NumberFormat(language, { style: "currency", currency: "EUR" });
  const price = (choice: PlanChoice) =>
    yearly
      ? text("perYear", { price: money.format(planYearlyPrice(choice, founder)) })
      : text("perMonth", { price: money.format(planMonthlyPrice(choice, "monthly", founder)) });
  const badger = app === "badger";
  const captions = [text("today"), text(badger ? "addBadger" : "addParrot"), text("remove")];
  const steps = offerSteps(shown, language);

  const turnOn = async () => {
    setWorking(true);
    setFailed(false);
    try {
      await api.setAutoScale({ enabled: true, billingPeriod, ...consent });
    } catch (error) {
      console.warn("[auto-plan] offer not turned on", { app, error: error instanceof Error ? error.message : String(error) });
      setFailed(true);
      setWorking(false);
      return;
    }
    console.info("[auto-plan] offer turned on", { app, billingPeriod });
    announcePlanChanged();
    onClose();
  };

  return (
    <UpgradeWindowFrame
      app={app}
      testIdPrefix="auto-plan-offer"
      title={text("title")}
      body={
        uploading
          ? text(badger ? "uploadingOneBadger" : "uploadingOneParrot", { name: uploading })
          : text(badger ? "uploadingBadger" : "uploadingParrot")
      }
      closeLabel={upgradeText("close")}
      closeDisabled={working}
      locked={working}
      onClose={onClose}
    >
      <div className="mb-[18px] mt-1 flex items-stretch gap-2 [@media(max-height:959px)]:mb-3">
        {steps.map((step, index) => (
          <Fragment key={captions[index]}>
            {index > 0 && (
              <span aria-hidden className="self-center text-[22px] text-[hsl(228_20%_76%)]">
                →
              </span>
            )}
            <div
              data-testid={`auto-plan-offer-step-${index}`}
              data-plan={step.choice.plan}
              className={cn(
                "flex min-w-0 flex-1 flex-col items-center rounded-2xl border px-2 py-3 text-[13px] text-[hsl(228_20%_80%)]",
                index === 1 ? "border-primary/50 bg-primary/10" : "border-transparent bg-[hsl(231_18%_24%)]",
              )}
            >
              <span>{captions[index]}</span>
              <span
                aria-hidden
                className="relative my-2.5 block h-[90px] w-[52px] overflow-hidden rounded-xl bg-[hsl(231_18%_32%)] [@media(max-height:959px)]:my-1.5 [@media(min-height:800px)_and_(max-height:959px)]:h-14 [@media(max-height:799px)]:h-9"
              >
                <span
                  className="absolute inset-x-0 bottom-0 bg-primary"
                  style={{ height: `${Math.min(100, Math.max(4, Math.round(step.fill * 100)))}%` }}
                />
              </span>
              <span>{text(badger ? "sizeBadger" : "sizeParrot", { size: step.size })}</span>
              <b className="mt-auto pt-1 text-base text-foreground">
                {PLAN_CONFIG[step.choice.plan].title}
              </b>
              <strong className="text-foreground">{price(step.choice)}</strong>
            </div>
          </Fragment>
        ))}
      </div>
      <ul className="mb-4 grid gap-1.5 text-left text-[14.5px] [@media(max-height:959px)]:mb-3 [@media(max-height:959px)]:gap-1">
        {[text("perkUp"), text(yearly ? "perkDownYearly" : "perkDownMonthly"), text("perkWarned")].map((perk) => (
          <li key={perk}>
            <b aria-hidden className="text-primary">
              ✓{" "}
            </b>
            {perk}
          </li>
        ))}
      </ul>
      <CheckoutConsentBoxes
        language={language}
        value={consent}
        onChange={setConsent}
        baseUrl={LEGAL_WEBSITE}
        testIdPrefix="auto-plan-offer"
        plain
      />
      {failed && (
        <p role="alert" data-testid="auto-plan-offer-failed" className="mt-3 text-sm text-red-300">
          {autoText("failed")}
        </p>
      )}
      <MainButton
        testId="auto-plan-offer-turn-on"
        disabled={working || !consent.acceptTerms || !consent.startNow}
        onClick={() => void turnOn()}
      >
        {working ? upgradeText("working") : autoText("turnOn")}
      </MainButton>
      <SecondButton testId="auto-plan-offer-decline" disabled={working} onClick={onClose}>
        {text("decline")}
      </SecondButton>
    </UpgradeWindowFrame>
  );
};
