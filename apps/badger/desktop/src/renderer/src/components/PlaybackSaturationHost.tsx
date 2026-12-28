/**
 * STOR-BW-07, STOR-BW-08, STOR-BW-10: a playback that busy servers refuse, stop or slow opens the upgrade window on the
 * plan they would not restrict. When no such plan can be shown (the account cannot be read, or its plan should not have
 * been restricted), the plain dialog says what happened.
 */
import { Suspense, lazy, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { AccountStorageSummary } from "@space/shared/api";
import { getAccountStorage } from "@/api";
import { useAuth } from "@/auth";
import PlaybackSaturationDialogs, { type SaturationPopup } from "@/components/PlaybackSaturationDialogs";
import { PLANS_PATH } from "@/lib/trafficOffer";
import { usePlaybackSaturation } from "@/lib/usePlaybackSaturation";
import { rendererLogger } from "@/logger";

const StorageUpgradeDialog = lazy(() => import("@/components/StorageUpgradeDialog"));
const log = rendererLogger.child({ scope: "traffic-offer" });

/** The user is told what happened within this time, with or without the offer. */
const STORAGE_WAIT_MS = 3000;

const readStorage = async (token: string): Promise<AccountStorageSummary> => {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error("timeout")), STORAGE_WAIT_MS);
  try {
    return await Promise.race([getAccountStorage(token), late.promise]);
  } finally {
    clearTimeout(timer);
  }
};

/** Free accounts are the ones refused, stopped or held to 480p; the paid plans below Scale are held to 1080p. */
const hasOffer = (popup: SaturationPopup, { plan, limitBytes }: AccountStorageSummary) =>
  limitBytes !== null && (popup === "slowed1080p" ? plan !== "free" && plan !== "tier3" : plan === "free");

export default function PlaybackSaturationHost() {
  const { t } = useTranslation();
  const { token } = useAuth();
  const navigate = useNavigate();
  const { refusals, stops } = usePlaybackSaturation();
  const [offered, setOffered] = useState<{ popup: SaturationPopup; storage: AccountStorageSummary } | null>(null);
  /** From the first notice until its window closes: another one meanwhile must not restart a payment. */
  const busy = useRef(false);

  const offer = useCallback(
    async (popup: SaturationPopup) => {
      if (busy.current) return true;
      busy.current = true;
      try {
        const storage = token ? await readStorage(token) : null;
        const shown = storage !== null && hasOffer(popup, storage);
        log.info({ popup, plan: storage?.plan, limitBytes: storage?.limitBytes, shown }, "busy servers: upgrade offer");
        if (shown) {
          setOffered({ popup, storage });
          return true;
        }
      } catch (error) {
        log.warn({ popup, error: error instanceof Error ? error.message : String(error) }, "busy servers: account storage unavailable");
      }
      busy.current = false;
      return false;
    },
    [token],
  );
  const close = () => {
    busy.current = false;
    setOffered(null);
  };
  const seePlans = () => {
    close();
    navigate(PLANS_PATH);
  };

  return (
    <>
      <PlaybackSaturationDialogs refusals={refusals} stops={stops} offer={offer} onUpgrade={seePlans} />
      {offered && (
        <Suspense fallback={null}>
          <StorageUpgradeDialog
            kind="video"
            items={[]}
            busy={{
              title: t(`saturation.${offered.popup}.title`),
              body: t(`saturation.${offered.popup}.body`),
              plan: offered.popup === "slowed1080p" ? "tier3" : undefined,
              onSeePlans: seePlans,
            }}
            storage={offered.storage}
            pendingLocalBytes={0}
            onContinue={close}
            onCancel={close}
          />
        </Suspense>
      )}
    </>
  );
}
