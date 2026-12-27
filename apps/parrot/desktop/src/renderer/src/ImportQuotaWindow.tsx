import { useEffect, useMemo, useState } from "react";
import { HardDrive } from "lucide-react";
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@space/ui";
import { useDesktopCheckoutConsent } from "@space/desktop-shell/components";
import type { AccountStorageSummary } from "@space/shared/api";
import { paymentPageLang, resolvePlanAction, type BillingStatus } from "@space/shared/billingCheckout";
import { formatLocalizedStorage, formatLocalizedStorageUsage, storageUsedPercent } from "@space/shared/format";
import { evaluateImportQuota } from "@space/shared/importQuota";
import { PLAN_CONFIG, planStorageGb, planYearlyPrice, type BillingPeriod } from "@space/shared/storagePlans";
import type { ParrotLanguage } from "../../shared/ipc";
import { pluralForm, type Translate } from "./i18n";
import { formatStorage, planResultText, useParrotPlanChange } from "./Plans";

/** One album of the import, as the window lists it to choose from. */
export type ImportQuotaItem = { id: string; label: string; bytes: number };

/** How the user let the import go on: after upgrading, on the current plan (nearly full), or with the ticked albums. */
export type ImportQuotaChoice = "upgraded" | "current-plan" | "selection";

type Props = {
  t: Translate;
  language: ParrotLanguage;
  items: ImportQuotaItem[];
  storage: AccountStorageSummary;
  pendingLocalBytes: number;
  billingPeriod: BillingPeriod;
  /** Import these albums now: all of them, or the ticked ones. */
  onContinue: (itemIds: string[], choice: ImportQuotaChoice) => void;
  /** Close without importing anything. */
  onCancel: () => void;
};

const log = (event: string, details: Record<string, unknown>) => console.info(`[import-quota] ${event}`, details);

/**
 * The import's storage check (PAR-QUOTA-01), shown instead of starting an import that would not fit the account or
 * would leave it more than 90% full, as Badger's import does (INGS-QUOTA-01/02). One album that does not fit: upgrade
 * to the smallest plan that holds it, or cancel. Several: upgrade, or tick the albums to import until they fit. Fits but
 * fills the account: the next plan up, or carry on. Upgrading goes through Parrot's plan change and then imports.
 */
export default function ImportQuotaWindow({ t, language, items, storage, pendingLocalBytes, billingPeriod, onContinue, onCancel }: Props) {
  const planChange = useParrotPlanChange();
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [billingLoaded, setBillingLoaded] = useState(false);
  // Every offer is a paid plan.
  const checkoutConsent = useDesktopCheckoutConsent({ language, billing, paid: true, testIdPrefix: "import-quota" });
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [upgrading, setUpgrading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = useMemo(() => evaluateImportQuota({ items, storage, pendingLocalBytes, billingPeriod }), [items, storage, pendingLocalBytes, billingPeriod]);
  const selection = useMemo(
    () => evaluateImportQuota({ items: items.filter((item) => selected.has(item.id)), storage, pendingLocalBytes, billingPeriod }),
    [items, selected, storage, pendingLocalBytes, billingPeriod],
  );
  const highUsage = all.verdict === "high-usage";
  const batch = !highUsage && items.length > 1;
  const mode = highUsage ? "high-usage" : batch ? "batch" : "single";
  const offer = highUsage ? all.nextPlan : all.smallestFittingPlan;
  const selectionFits = selected.size > 0 && selection.verdict !== "does-not-fit";
  const action = billingLoaded && offer ? resolvePlanAction(offer.plan, billing) : null;

  useEffect(() => {
    log("shown", {
      mode,
      verdict: all.verdict,
      items: items.length,
      neededBytes: all.neededBytes,
      spaceLeftBytes: all.spaceLeftBytes,
      pendingLocalBytes,
      plan: storage.plan,
      offer: offer ? { plan: offer.plan, addonCount: offer.addonCount, billingPeriod: offer.billingPeriod } : null,
    });
    // Once, as the window opens: its figures are fixed for its life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let live = true;
    void window.parrot.getBillingStatus().then(
      (status) => {
        if (!live) return;
        // A billing status that cannot be read offers no upgrade (`billing_unknown`).
        setBilling(status.ok ? status.value : null);
        setBillingLoaded(true);
      },
      () => {
        if (live) setBillingLoaded(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const money = useMemo(() => new Intl.NumberFormat(language, { style: "currency", currency: "EUR" }), [language]);
  const planName = offer ? `${PLAN_CONFIG[offer.plan].title} ${formatStorage(planStorageGb(offer), language)}` : "";
  const price = !offer
    ? ""
    : offer.billingPeriod === "annual"
      ? t("import.quota.priceAnnual", { price: money.format(offer.monthlyPrice), total: money.format(planYearlyPrice(offer)) })
      : t("import.quota.priceMonthly", { price: money.format(offer.monthlyPrice) });

  const upgrade = async () => {
    if (!offer || upgrading) return;
    setUpgrading(true);
    setError(null);
    const request = { plan: offer.plan, billingPeriod: offer.billingPeriod, addonCount: offer.addonCount };
    log("upgrade-requested", { mode, ...request, provider: billing?.provider ?? null });
    const result = await planChange.run({ ...request, lang: paymentPageLang(language), consent: checkoutConsent.consent }, billing);
    setUpgrading(false);
    if (result.kind === "changed" || result.kind === "paid") {
      log("upgraded", { mode, ...request, result: result.kind, items: items.length });
      onContinue(
        items.map((item) => item.id),
        "upgraded",
      );
      return;
    }
    log("upgrade-failed", { mode, ...request, result });
    setError(planResultText(t, result, language));
  };

  const cancel = () => {
    if (upgrading) return;
    log("cancelled", { mode, items: items.length });
    onCancel();
  };

  const toggle = (id: string, checked: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  // Rounded down: 100% only when the import fills the account exactly or more (STOR-UNIT-01).
  const percentAfter = storageUsedPercent(all.usageRatioAfter, 1);
  // What the import needs against the space left, each as one pair, so a refused import never reads as fitting (STOR-UNIT-01).
  const allFigures = formatLocalizedStorageUsage(all.neededBytes, all.spaceLeftBytes, language);
  const selectionFigures = formatLocalizedStorageUsage(selection.neededBytes, all.spaceLeftBytes, language);
  const waiting = planChange.state.phase === "waiting";

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent data-testid="import-quota-dialog" data-mode={mode} className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5 shrink-0 text-primary" aria-hidden />
            {t(highUsage ? "import.quota.titleHighUsage" : "import.quota.titleDoesNotFit")}
          </DialogTitle>
          <DialogDescription data-testid="import-quota-summary">
            {highUsage
              ? t("import.quota.bodyHighUsage", { left: formatLocalizedStorage(Math.max(0, all.spaceLeftAfterBytes), language), percent: percentAfter })
              : t("import.quota.bodyDoesNotFit", { needed: allFigures.used, left: allFigures.limit })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {offer ? (
            <p data-testid="import-quota-offer">{t(highUsage ? "import.quota.offerNext" : "import.quota.offerFits", { plan: planName, price })}</p>
          ) : (
            <p data-testid="import-quota-no-plan" className="text-muted-foreground">
              {t(highUsage ? "import.quota.largestPlan" : "import.quota.noPlanFits")}
            </p>
          )}
          {batch ? (
            <div>
              <div className="mb-1 text-xs font-medium">{t("import.quota.chooseLabel")}</div>
              <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border bg-muted/10 px-3 py-2 text-xs">
                {items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3">
                    <label className="flex min-w-0 cursor-pointer items-center gap-2">
                      <Checkbox
                        data-testid="import-quota-item"
                        data-item-id={item.id}
                        checked={selected.has(item.id)}
                        disabled={upgrading}
                        onCheckedChange={(checked) => toggle(item.id, checked)}
                      />
                      <span className="truncate" title={item.label}>
                        {item.label}
                      </span>
                    </label>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{formatLocalizedStorage(item.bytes, language)}</span>
                  </li>
                ))}
              </ul>
              <div
                data-testid="import-quota-selection-total"
                className={`mt-1 text-xs ${selected.size > 0 && !selectionFits ? "text-destructive" : "text-muted-foreground"}`}
              >
                {t("import.quota.selectionTotal", { selected: selectionFigures.used, left: selectionFigures.limit })}
              </div>
            </div>
          ) : null}
          {action?.kind === "unavailable" ? (
            <p data-testid="import-quota-upgrade-unavailable" className="text-xs text-muted-foreground">
              {planResultText(t, action, language)}
            </p>
          ) : null}
          {offer && !waiting ? checkoutConsent.boxes : null}
          {waiting ? (
            <div data-testid="import-quota-payment-waiting" className="space-y-2 text-xs">
              <p>{t("plan.waiting")}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" data-testid="import-quota-payment-reopen" onClick={planChange.reopen}>
                  {t("plan.reopen")}
                </Button>
                <Button size="sm" variant="outline" data-testid="import-quota-payment-stop" onClick={planChange.stop}>
                  {t("plan.stop")}
                </Button>
              </div>
            </div>
          ) : null}
          {error ? (
            <p role="alert" data-testid="import-quota-error" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter className="gap-2 sm:justify-end">
          {highUsage ? (
            <Button
              variant="outline"
              data-testid="import-quota-continue"
              disabled={upgrading}
              onClick={() => {
                log("continue", { mode, items: items.length });
                onContinue(
                  items.map((item) => item.id),
                  "current-plan",
                );
              }}
            >
              {t("import.quota.continue")}
            </Button>
          ) : (
            <Button variant="outline" data-testid="import-quota-cancel" disabled={upgrading} onClick={cancel}>
              {t("import.quota.cancel")}
            </Button>
          )}
          {batch ? (
            <Button
              variant="outline"
              data-testid="import-quota-import-selected"
              disabled={upgrading || !selectionFits}
              onClick={() => {
                const ids = items.filter((item) => selected.has(item.id)).map((item) => item.id);
                log("continue", { mode, choice: "selection", items: ids.length, neededBytes: selection.neededBytes });
                onContinue(ids, "selection");
              }}
            >
              {t(`import.quota.importSelected.${pluralForm(language, selected.size)}`, { n: selected.size })}
            </Button>
          ) : null}
          {offer && action && action.kind !== "unavailable" ? (
            <Button data-testid="import-quota-upgrade" disabled={upgrading || !checkoutConsent.ready} onClick={() => void upgrade()}>
              {upgrading ? t("import.quota.upgrading") : t("import.quota.upgrade", { plan: PLAN_CONFIG[offer.plan].title })}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
