import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@space/ui";

type FileIngestionAbove1080pDialogProps = {
  /** How many videos of the import would get a 1080p version. */
  count: number;
  /** "4K", "2K" or "2K/4K". */
  resolution: string;
  /** The time and the size are still being measured on this computer. */
  estimating: boolean;
  /** For all the videos together; null while measuring, or when one could not be measured. */
  cost: { time: string; size: string } | null;
  onAnswer: (add: boolean, remember: boolean) => void;
  onSeeScale: () => void;
  /** Closed without an answer: nothing is imported. */
  onCancel: () => void;
};

/**
 * INGS-QUAL-06: Standard plays videos above 1080p, but at a 1080p speed while the servers are very busy. The import asks
 * whether this computer also makes a 1080p version for those moments, with what it costs.
 */
export default function FileIngestionAbove1080pDialog({
  count,
  resolution,
  estimating,
  cost,
  onAnswer,
  onSeeScale,
  onCancel,
}: FileIngestionAbove1080pDialogProps) {
  const { t } = useTranslation();
  const [remember, setRemember] = useState(false);

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent data-testid="import-above-1080p-dialog" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("ingestion.above1080p.title", { count, resolution })}</DialogTitle>
          <DialogDescription>{t("ingestion.above1080p.body", { count, resolution })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p>
            {t("ingestion.above1080p.offer", { count })}{" "}
            <span data-testid="import-above-1080p-cost" className="font-medium">
              {cost
                ? t("ingestion.above1080p.cost", cost)
                : t(estimating ? "ingestion.above1080p.estimating" : "ingestion.above1080p.costUnknown")}
            </span>
          </p>
          <p className="text-muted-foreground">
            {t("ingestion.above1080p.scale")}{" "}
            <button
              type="button"
              data-testid="import-above-1080p-scale"
              className="font-medium text-primary underline-offset-4 hover:underline"
              onClick={onSeeScale}
            >
              {t("ingestion.above1080p.seeScale")}
            </button>
          </p>
          <label className="flex items-center gap-2 text-muted-foreground">
            <Checkbox
              data-testid="import-above-1080p-remember"
              checked={remember}
              onCheckedChange={(checked) => setRemember(Boolean(checked))}
            />
            <span>{t("ingestion.above1080p.remember")}</span>
          </label>
        </div>
        <DialogFooter className="gap-2 sm:justify-end">
          <Button variant="outline" data-testid="import-above-1080p-without" onClick={() => onAnswer(false, remember)}>
            {t("ingestion.above1080p.without")}
          </Button>
          <Button data-testid="import-above-1080p-add" onClick={() => onAnswer(true, remember)}>
            {t("ingestion.above1080p.add", { count })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
