/**
 * STOR-BW-07, STOR-BW-08, STOR-BW-10: what a saturated silo did to a playback.
 *  - `refused`: the silo refused a new playback (`refusals` went up).
 *  - `stopped`: the playback in progress ended because of the saturation (`stops` went up).
 *  - `slowed480p`, `slowed1080p`: the upgrade button of the lower quality's notice was pressed.
 * `offer` shows the upgrade window; the plain dialog here is for when it cannot. Both counters come from the main
 * process and only the silo decides who is refused or stopped (free accounts), so one opens on every increment seen
 * after mount. Nothing resumes by itself: the user presses play again.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@space/ui";
import { onTrafficOffer } from "@/lib/trafficOffer";

export type SaturationPopup = "refused" | "stopped" | "slowed480p" | "slowed1080p";

export type PlaybackSaturationDialogsProps = {
  refusals: number;
  stops: number;
  /** Shows the upgrade window; false when there is no plan to offer. */
  offer: (popup: SaturationPopup) => Promise<boolean>;
  /** Opens the plans (Settings > Account). */
  onUpgrade: () => void;
};

export default function PlaybackSaturationDialogs({ refusals, stops, offer, onUpgrade }: PlaybackSaturationDialogsProps) {
  const { t } = useTranslation();
  const [popup, setPopup] = useState<SaturationPopup | null>(null);
  const seenRefusals = useRef(refusals);
  const seenStops = useRef(stops);

  const show = useCallback(
    async (next: SaturationPopup) => {
      if (!(await offer(next))) setPopup(next);
    },
    [offer],
  );

  useEffect(() => {
    if (refusals > seenRefusals.current) void show("refused");
    seenRefusals.current = refusals;
  }, [refusals, show]);

  useEffect(() => {
    if (stops > seenStops.current) void show("stopped");
    seenStops.current = stops;
  }, [stops, show]);

  useEffect(() => onTrafficOffer((cap) => void show(cap === "480p" ? "slowed480p" : "slowed1080p")), [show]);

  if (popup === null) return null;
  const close = () => setPopup(null);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent className="sm:max-w-md border border-[#30363d] bg-[#161b22] text-white shadow-2xl">
        <DialogHeader>
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#bb800926]">
            <AlertTriangle className="h-6 w-6 text-[#d29922]" aria-hidden />
          </div>
          <DialogTitle>{t(`saturation.${popup}.title`)}</DialogTitle>
          <DialogDescription className="text-[#8b949e]">{t(`saturation.${popup}.body`)}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            onClick={() => {
              close();
              onUpgrade();
            }}
          >
            {t(popup === "slowed1080p" ? "saturation.upgradeScale" : "saturation.upgrade")}
          </Button>
          <Button type="button" variant="secondary" onClick={close}>
            {t("saturation.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
