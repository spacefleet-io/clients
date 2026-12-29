import { useState } from "react";
import { CheckoutConsentBoxes, NO_CHECKOUT_CONSENT } from "@space/legal/components";
import { cn } from "@space/ui";
import { autoScaleAvailable, type AutoScaleApi, type AutoScaleInput, type BillingStatus } from "@space/shared/billingCheckout";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { formatLocalizedStorage } from "@space/shared/format";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { PLAN_CONFIG, cheapestFittingPlan, nextPlanUp, planStorageGb, planTakesAbove1080p, type BillingPeriod, type PlanChoice } from "@space/shared/storagePlans";
import { LEGAL_WEBSITE } from "@space/shared/websiteLinks";
import type { PlanPick } from "../planPick";
import { autoPlanText } from "./auto-plan-strings";
import { storageUpgradeText } from "./storage-upgrade-strings";

export type AutoPlanCardProps = {
  language: ClientUiLanguage;
  testIdPrefix: string;
  billing: BillingStatus | null;
  current: PlanChoice & { billingPeriod: BillingPeriod | null };
  /** What the account stores, uploads under way included. */
  usedBytes: number;
  /** ACCT-REF-02: what paying referred friends add to any plan. */
  referralBonusBytes: number;
  api: AutoScaleApi;
  onChanged: () => void | Promise<void>;
  /** ACCT-SCALE-03: picks the next bigger plan, whose payment window takes another card. */
  onPayOtherCard: (pick: PlanPick) => void;
};

/**
 * The automatic plan's switch under the plan cards (ACCT-SCALE-01/02), for both desktop apps and the website. Turning it
 * on asks for the two boxes of WEB-LEGAL-18 once; turning it off is immediate. Nothing shows until payments are open.
 */
export const AutoPlanCard = ({ language, testIdPrefix, billing, current, usedBytes, referralBonusBytes, api, onChanged, onPayOtherCard }: AutoPlanCardProps) => {
  const text = autoPlanText(language);
  const upgradeText = storageUpgradeText(language);
  const [opened, setOpened] = useState(false);
  const [chosenPeriod, setChosenPeriod] = useState<BillingPeriod | null>(null);
  const [consent, setConsent] = useState(NO_CHECKOUT_CONSENT);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!billing || !autoScaleAvailable(billing)) return null;

  const id = `${testIdPrefix}-auto`;
  const setting = billing.autoScale;
  const card = billing.subscription?.card ?? null;
  const period = setting?.billingPeriod ?? chosenPeriod ?? current.billingPeriod ?? "monthly";
  // As the renewal does (ACCT-SCALE-01): a library with videos above 1080p stays on the plans that take them.
  const above1080p = setting?.mayStoreAbove1080p === true && planTakesAbove1080p(current.plan);
  const planBytes = usedBytes - referralBonusBytes;
  const fit = cheapestFittingPlan(planBytes, period, { above1080p });
  const keptFor4k = above1080p && !planTakesAbove1080p(cheapestFittingPlan(planBytes, period).plan);
  const used = formatLocalizedStorage(usedBytes, language);
  const plan = PLAN_CONFIG[fit.plan].title;
  const change = planStorageGb(fit) - planStorageGb(current);
  const retryDate = formatAccessDate(setting?.declined?.retryAt, language);

  const save = async (input: AutoScaleInput) => {
    setWorking(true);
    setFailed(false);
    console.info("[auto-plan] change", { screen: testIdPrefix, ...input });
    try {
      await api.setAutoScale(input);
      // A library already over its plan moves up now instead of at the next upload.
      if (input.enabled) console.info("[auto-plan] room", { result: (await api.makeAutoScaleRoom(0)).result });
      setOpened(false);
      setConsent(NO_CHECKOUT_CONSENT);
    } catch (error) {
      console.warn("[auto-plan] change failed", { screen: testIdPrefix, error: error instanceof Error ? error.message : String(error) });
      setFailed(true);
    }
    try {
      await onChanged();
    } finally {
      setWorking(false);
    }
  };

  const periodChoice = (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-[hsl(228_20%_76%)]">{text("billed")}</span>
      <div role="radiogroup" aria-label={text("billed")} className="flex rounded-xl bg-[hsl(231_18%_26%)] p-1">
        {(["monthly", "annual"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={period === value}
            disabled={working}
            data-testid={`${id}-period-${value}`}
            onClick={() => {
              if (value === period) return;
              if (setting) void save({ enabled: true, billingPeriod: value });
              else setChosenPeriod(value);
            }}
            className={cn(
              "rounded-[9px] px-4 py-[7px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              period === value ? "bg-primary font-bold text-[hsl(231_40%_10%)]" : "text-[hsl(228_20%_80%)]",
            )}
          >
            {upgradeText(value === "annual" ? "yearly" : "monthly")}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <section data-testid={id} data-on={setting ? "true" : "false"} className="mt-4 space-y-4 rounded-[18px] bg-[hsl(232_22%_18%)] p-5 text-foreground">
      <div className="flex items-center gap-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <h3 className="text-base font-bold">{text("heading")}</h3>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                setting ? "bg-primary/20 text-primary" : "bg-[hsl(231_18%_28%)] text-[hsl(228_20%_76%)]",
              )}
            >
              {text(setting ? "on" : "off")}
            </span>
          </div>
          <p className="mt-1 text-sm text-[hsl(228_20%_76%)]" data-testid={`${id}-text`}>
            {!setting || change > 0 ? text("about") : text(change < 0 ? "smaller" : keptFor4k ? "keptFor4k" : "fits", { used, plan })}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={setting !== null}
          aria-expanded={setting ? undefined : opened}
          aria-label={text("heading")}
          disabled={working}
          data-testid={`${id}-switch`}
          onClick={() => {
            if (setting) void save({ enabled: false });
            else setOpened((open) => !open);
          }}
          className={cn(
            "relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60",
            setting ? "bg-primary" : "bg-[hsl(231_18%_34%)]",
          )}
        >
          <span className={cn("absolute top-1 h-5 w-5 rounded-full bg-white transition-[left]", setting ? "left-6" : "left-1")} />
        </button>
      </div>

      {setting?.declined && (
        <div role="alert" data-testid={`${id}-declined`} className="space-y-3 rounded-xl border border-red-400/40 bg-red-500/10 p-4 text-sm">
          <p>
            {text("declined")} {retryDate && text("retryOn", { date: retryDate })}
          </p>
          <button
            type="button"
            data-testid={`${id}-other-card`}
            onClick={() => onPayOtherCard({ ...nextPlanUp(current), billingPeriod: period })}
            className="rounded-xl bg-primary px-4 py-2.5 font-bold text-[hsl(231_40%_10%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
          >
            {text("otherCard")}
          </button>
        </div>
      )}

      {setting && (
        <>
          {periodChoice}
          <ul className="list-disc space-y-1 pl-5 text-sm text-[hsl(228_20%_80%)]">
            <li>{card ? text("up", { last4: card.last4 }) : text("upNoCard")}</li>
            <li data-testid={`${id}-down`}>{text((current.billingPeriod ?? period) === "annual" ? "downYearly" : "downMonthly")}</li>
            <li>{text("warned")}</li>
          </ul>
        </>
      )}

      {!setting && opened && !card && (
        <p className="text-sm" data-testid={`${id}-needs-card`}>
          {text("needsCard")}
        </p>
      )}
      {!setting && opened && card && (
        <div className="space-y-4" data-testid={`${id}-confirm`}>
          {periodChoice}
          <CheckoutConsentBoxes
            language={language}
            value={consent}
            onChange={setConsent}
            baseUrl={LEGAL_WEBSITE}
            testIdPrefix={id}
            plain
          />
          <button
            type="button"
            data-testid={`${id}-turn-on`}
            disabled={working || !consent.acceptTerms || !consent.startNow}
            onClick={() => void save({ enabled: true, billingPeriod: period, ...consent })}
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-[hsl(231_40%_10%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground disabled:opacity-50"
          >
            {working ? upgradeText("working") : text("turnOn")}
          </button>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-sm text-red-300" data-testid={`${id}-failed`}>
          {text("failed")}
        </p>
      )}
    </section>
  );
};
