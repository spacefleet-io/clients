/**
 * The titles an over-quota account would lose (ACCT-OVER-01) and those already removed (ACCT-OVER-04), named from the
 * library (`AtRiskTitles`, with a download button for each title at risk). Deleting titles in the library is the other
 * way out; the upgrade opens the upgrade window, and the automatic plan is switched on here (`OverQuotaAutoPlan`).
 */
import { useTranslation } from "react-i18next";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@space/ui";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import type { AccountOverQuotaTitles } from "@/api";
import { AtRiskTitles, placementLabel, useNamedPlacements } from "@/components/AtRiskTitles";
import { OverQuotaAutoPlan } from "@/components/OverQuotaAutoPlan";

export type OverQuotaTitlesDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titles: AccountOverQuotaTitles;
  /** When the server deletes the titles at risk; null once no timeline runs. */
  deletionAt: string | null;
  onUpgrade: () => void;
};

export default function OverQuotaTitlesDialog({ open, onOpenChange, titles, deletionAt, onUpgrade }: OverQuotaTitlesDialogProps) {
  const { t, i18n } = useTranslation();
  const atRisk = useNamedPlacements(titles.atRisk);
  const removed = useNamedPlacements(titles.removed);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col" data-testid="over-quota-dialog">
        <DialogHeader>
          <DialogTitle>{t("account.overQuota.dialogTitle")}</DialogTitle>
          <DialogDescription>{t("account.overQuota.options")}</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto pr-1">
          {titles.atRisk.length > 0 && (
            <>
              <Button size="sm" onClick={onUpgrade} data-testid="over-quota-dialog-upgrade">
                {t("account.overQuota.upgrade")}
              </Button>
              <OverQuotaAutoPlan onFits={() => onOpenChange(false)} onPayOtherCard={onUpgrade} />
            </>
          )}
          {!atRisk || !removed ? (
            <p className="text-sm text-muted-foreground" data-testid="over-quota-loading">
              {t("account.overQuota.loading")}
            </p>
          ) : (
            <div className="space-y-4 text-sm">
              {atRisk.length > 0 && (
                <AtRiskTitles titles={atRisk} deletionAt={deletionAt} remainingOverBytes={titles.remainingOverBytes} />
              )}
              {removed.length > 0 && (
                <section className="space-y-2" data-testid="over-quota-removed">
                  <h3 className="font-medium">{t("account.overQuota.removedTitle")}</h3>
                  <ul className="space-y-1">
                    {removed.map((item) => (
                      <li key={item.placementId} className="flex items-center gap-2" data-testid={`over-quota-removed-${item.placementId}`}>
                        <span className="min-w-0 flex-1 truncate">{placementLabel(t, item)}</span>
                        <span className="text-xs text-muted-foreground">
                          {t("account.overQuota.removedOn", { date: formatAccessDate(item.deletedAt, i18n.language) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
