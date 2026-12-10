import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@space/ui";
import { Clock } from "lucide-react";

export type BrokenTimestampsItem = {
  /** Candidate id. */
  id: string;
  /** The file name, as the user picked it. */
  label: string;
  /**
   * How long "Re-encode to fix" takes for this file on this computer, with the other re-encodes
   * of the import running beside it; null when it could not be measured.
   */
  estimatedSeconds: number | null;
};

type FileIngestionBrokenTimestampsDialogProps = {
  items: BrokenTimestampsItem[];
  /** Wall time until every measured file is re-encoded (they run side by side, so not the sum); null when none was measured. */
  totalSeconds: number | null;
  /** Import these files re-encoded from their frames (fresh timestamps). */
  onReencode: () => void;
  /** Leave these files out of the import; the others are imported as usual. */
  onDrop: () => void;
  /** Closed without a choice: nothing is imported. */
  onCancel: () => void;
};

/** "about 25 minutes", "about 1 h 05 min", "less than a minute". */
export const formatReencodeDuration = (seconds: number, t: TFunction): string => {
  if (seconds < 60) return t("ingestion.brokenTimestamps.lessThanMinute");
  const minutes = Math.ceil(seconds / 60);
  const time =
    minutes < 60
      ? t("ingestion.brokenTimestamps.minutes", { count: minutes })
      : t("ingestion.brokenTimestamps.hoursMinutes", {
          hours: Math.floor(minutes / 60),
          minutes: String(minutes % 60).padStart(2, "0"),
        });
  return t("ingestion.brokenTimestamps.about", { time });
};

/**
 * INGS-SOURCE-04: files whose video timestamps are damaged would judder on every player.
 * The import asks once, for all of them: re-encode them to fix it (with the time it takes
 * on this computer, per file and for the whole import) or leave them out.
 */
export default function FileIngestionBrokenTimestampsDialog({
  items,
  totalSeconds,
  onReencode,
  onDrop,
  onCancel,
}: FileIngestionBrokenTimestampsDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent data-testid="import-broken-ts-dialog" className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5 shrink-0 text-primary" aria-hidden />
            {t("ingestion.brokenTimestamps.title", { count: items.length })}
          </DialogTitle>
          <DialogDescription>{t("ingestion.brokenTimestamps.body", { count: items.length })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border bg-muted/10 px-3 py-2 text-xs">
            {items.map((item) => (
              <li key={item.id} data-testid="import-broken-ts-item" data-item-id={item.id} className="flex items-center justify-between gap-3">
                <span className="truncate" title={item.label}>
                  {item.label}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {item.estimatedSeconds === null
                    ? t("ingestion.brokenTimestamps.timeUnknown")
                    : formatReencodeDuration(item.estimatedSeconds, t)}
                </span>
              </li>
            ))}
          </ul>
          {totalSeconds !== null ? (
            <div data-testid="import-broken-ts-total" className="text-xs text-muted-foreground">
              {t("ingestion.brokenTimestamps.total", { time: formatReencodeDuration(totalSeconds, t) })}
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">{t("ingestion.brokenTimestamps.note")}</p>
        </div>
        <DialogFooter className="gap-2 sm:justify-end">
          <Button variant="outline" data-testid="import-broken-ts-drop" onClick={onDrop}>
            {t("ingestion.brokenTimestamps.drop")}
          </Button>
          <Button data-testid="import-broken-ts-reencode" onClick={onReencode}>
            {t("ingestion.brokenTimestamps.reencode")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
