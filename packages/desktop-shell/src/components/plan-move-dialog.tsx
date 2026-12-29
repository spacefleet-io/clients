import { Loader2 } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@space/ui";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { storageUnitName } from "@space/shared/format";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { PLAN_CONFIG, isPlanId, planMonthlyPrice, planStorageGb, planYearlyPrice } from "@space/shared/storagePlans";
import type { PlanPick } from "../planPick";
import { isSamePlan } from "./plan-booking-text";
import { planCardsText } from "./plan-cards-strings";
import { storageUpgradeText } from "./storage-upgrade-strings";

export type PlanMoveDialogProps = {
  language: ClientUiLanguage;
  testIdPrefix: string;
  pick: PlanPick;
  /** The account's plan today. */
  current: { plan: string; addonCount: number };
  founder: boolean;
  /** When the change starts (`planMoveStart`): null for right away. */
  startsAt: string | null;
  /** The renewal is due today, so the saved card pays the picked plan today (`planMoveStart`). */
  paidToday: boolean;
  working: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** The short confirmation of a change without the payment window: a smaller plan, the other period, Free (ACCT-PLAN-07/12/19). */
export function PlanMoveDialog({ language, testIdPrefix, pick, current, founder, startsAt, paidToday, working, onConfirm, onCancel }: PlanMoveDialogProps) {
  const text = planCardsText(language);
  const windowText = storageUpgradeText(language);
  const money = new Intl.NumberFormat(language, { style: "currency", currency: "EUR" });
  const yearly = pick.billingPeriod === "annual";
  const plan = PLAN_CONFIG[pick.plan].title;
  // Fewer blocks on Scale is a smaller plan, not a switch of period.
  const sizeStays = isSamePlan(pick, current);
  const title = pick.plan === "free" ? text("backToFree") : sizeStays ? text(yearly ? "toYearly" : "toMonthly") : text("moveTo", { plan });
  const date = formatAccessDate(startsAt, language);
  const body = text(
    paidToday ? "todayPlan" : !date ? "nowPlan" : pick.plan === "free" ? "laterFree" : sizeStays ? (yearly ? "laterYearly" : "laterMonthly") : "laterPlan",
    {
      plan,
      current: isPlanId(current.plan) ? PLAN_CONFIG[current.plan].title : current.plan,
      date: date ?? "",
      size: `${planStorageGb(pick)} ${storageUnitName("GB", language)}`,
      price: yearly
        ? text("perYear", { price: money.format(planYearlyPrice(pick, founder)) })
        : text("perMonth", { price: money.format(planMonthlyPrice(pick, "monthly", founder)) }),
    },
  );
  return (
    <Dialog open onOpenChange={(open) => !open && !working && onCancel()}>
      <DialogContent overlayClassName="z-110" className="z-110 max-w-md" data-testid={`${testIdPrefix}-move`} data-plan={pick.plan}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription data-testid={`${testIdPrefix}-move-body`}>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={working} onClick={onCancel} data-testid={`${testIdPrefix}-move-cancel`}>
            {windowText("notNow")}
          </Button>
          <Button type="button" disabled={working} onClick={onConfirm} data-testid={`${testIdPrefix}-move-confirm`}>
            {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {working ? windowText("working") : title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
