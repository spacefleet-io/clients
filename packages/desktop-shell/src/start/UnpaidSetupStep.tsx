/**
 * ACCT-UNPAID-06 / ACCT-UNPAID-04: the key step's place when the API refused the account's first library because the
 * plan has ended. The plan screen is not reachable during setup, so Renew renews the account's current plan right
 * there through the same plan change as the plan screen, reads the account's access again and, once it is paid, goes
 * on with the kept key (Try again). Mounted only on that screen, so setup never listens for payments otherwise.
 */
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { paymentPageLang, type BillingStatus } from "@space/shared/billingCheckout";
import { isAccessUnpaid } from "@space/shared/effectiveAccess";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { unpaidLibrarySetupText } from "@space/shared/unpaidLibrarySetup";
import { DesktopUnpaidSetupStep, useDesktopCheckoutConsent } from "../components";
import { createPlanClient, planResultText, useBridgePlanChange } from "../plan";
import { startLog, type StartApp } from "./app";

type Props = {
  app: StartApp;
  language: ClientUiLanguage;
  progress: ComponentProps<typeof DesktopUnpaidSetupStep>["progress"];
  secondary: ReactNode;
  /** Publishes the kept key again; the step stays while the API still refuses it. */
  onTryAgain: () => void;
  tryingAgain: boolean;
  /** The kept key was refused again after Try again or a renewal: the plan is still not renewed. */
  refusedAgain: boolean;
};

const useUnpaidSetupRenew = (app: StartApp, language: ClientUiLanguage) => {
  const log = useMemo(() => startLog(app, "unpaid-setup").info, [app]);
  const planChange = useBridgePlanChange(useMemo(() => createPlanClient(app.bridge), [app]));
  // WEB-LEGAL-18: read as the step opens, so the boxes show before Renew is pressed. Unpaid = a paid plan to renew.
  const [shownBilling, setShownBilling] = useState<BillingStatus | null>(null);
  const { consent, ready, boxes } = useDesktopCheckoutConsent({ language, billing: shownBilling, paid: true, testIdPrefix: "unpaid-setup" });
  useEffect(() => {
    let live = true;
    void app.bridge().getBillingStatus().then(
      (status) => {
        log("billing status", { provider: status.ok ? status.value.provider : null });
        if (live && status.ok) setShownBilling(status.value);
      },
      (error: unknown) => log("billing status unreadable", { error: String(error) }),
    );
    return () => {
      live = false;
    };
  }, [app, log]);
  const [renewing, setRenewing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const notRenewed = unpaidLibrarySetupText(language, app.id, "computer").notRenewed;

  const renew = async (): Promise<boolean> => {
    if (renewing) return false;
    setRenewing(true);
    setMessage(null);
    try {
      const [sub, status] = await Promise.all([app.bridge().getSubscription(), app.bridge().getBillingStatus()]);
      if (!sub.ok) {
        log("subscription unreadable", { code: sub.code });
        setMessage(notRenewed);
        return false;
      }
      const billing: BillingStatus | null = status.ok ? status.value : null;
      if (billing?.provider === "stancer" && shownBilling?.provider !== "stancer") {
        // The first read had not come back: show the boxes now, pay on the next press.
        log("renew held for the consent boxes");
        setShownBilling(billing);
        return false;
      }
      const request = {
        plan: sub.value.plan,
        billingPeriod: sub.value.billingPeriod ?? "monthly",
        addonCount: sub.value.plan === "tier3" ? sub.value.storageAddonCount : 0,
      } as const;
      log("renew requested", { ...request, provider: billing?.provider ?? null });
      const result = await planChange.run({ ...request, lang: paymentPageLang(language), consent }, billing);
      log("renew result", { result });
      // Applied or booked: read the access again. Anything else is said as the plan screen says it.
      const applied =
        result.kind === "changed" ||
        result.kind === "paid" ||
        result.kind === "endsAt" ||
        result.kind === "booked" ||
        result.kind === "bookingCancelled";
      if (!applied) {
        setMessage(planResultText(language, result));
        return false;
      }
      const access = await app.bridge().getAccountAccess();
      const paid = access.ok && !isAccessUnpaid(access.value);
      log("access after renew", { paid, state: access.ok ? (access.value?.state ?? null) : access.code });
      if (!paid) setMessage(notRenewed);
      return paid;
    } catch (error) {
      log("renew failed", { error: error instanceof Error ? error.message : String(error) });
      setMessage(notRenewed);
      return false;
    } finally {
      setRenewing(false);
    }
  };

  return { renew, renewing, message, consentBoxes: boxes, consentReady: ready };
};

export const UnpaidSetupStep = ({ app, language, progress, secondary, onTryAgain, tryingAgain, refusedAgain }: Props) => {
  const { renew, renewing, message, consentBoxes, consentReady } = useUnpaidSetupRenew(app, language);
  const onRenew = async () => {
    if (await renew()) onTryAgain();
  };
  return (
    <DesktopUnpaidSetupStep
      language={language}
      app={app.id}
      progress={progress}
      mascotSrc={app.mascotSrc}
      mascotGlowClassName={app.mascotGlowClassName}
      onRenew={() => void onRenew()}
      renewing={renewing}
      consentBoxes={consentBoxes}
      consentReady={consentReady}
      onTryAgain={onTryAgain}
      tryingAgain={tryingAgain}
      message={message ?? (refusedAgain ? unpaidLibrarySetupText(language, app.id, "computer").notRenewed : null)}
      secondary={secondary}
    />
  );
};
