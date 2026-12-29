import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@space/ui";
import { planTakesAbove1080p } from "@space/shared/storagePlans";
import type { AccountStorageSummary, CheckoutQuote } from "@space/shared/api";
import {
  announcePlanChanged,
  autoScaleAvailable,
  paymentPageLang,
  paymentsNotOpen,
  resolvePlanAction,
  type AutoScaleApi,
  type BillingStatus,
  type PaidPlanId,
  type PlanChangeApi,
  type PlanChangeResult,
  type PlanChangeState,
  type PlanUnavailableReason,
} from "@space/shared/billingCheckout";
import { formatLocalizedStorage, storageUnitName, storageUsedPercent } from "@space/shared/format";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { evaluateImportQuota, type PlanOffer } from "@space/shared/importQuota";
import {
  PLAN_CONFIG,
  isPlanId,
  planLimitBytes,
  planMonthlyPrice,
  planStorageGb,
  planYearlyPrice,
  type BillingPeriod,
  type PlanId,
} from "@space/shared/storagePlans";
import { usePlanChange } from "../hooks/usePlanChange";
import type { PaymentViewBridge, PaymentViewEvent } from "../main-shell/paymentViewBridge";
import { autoPlanText } from "./auto-plan-strings";
import { useDesktopCheckoutConsent } from "./desktop-checkout-consent";
import { EmbeddedPayment } from "./embedded-payment";
import { PaymentFrame } from "./payment-frame";
import { PaymentViewArea } from "./payment-view-area";
import { storageUpgradeNoun, storageUpgradeNumber, storageUpgradeText, type StorageUpgradeKind } from "./storage-upgrade-strings";
import { MainButton, SecondButton, UpgradeWindowFrame } from "./upgrade-window-frame";

export type StorageUpgradeItem = {
  id: string;
  /** What the tick list shows. */
  label: string;
  /** Its size once stored: the original, each copy and the seek-bar pictures. */
  bytes: number;
  /** The clean title, when known: the window speaks of it by name. */
  name?: string;
};

export type StorageUpgradeChoice = "upgraded" | "current-plan" | "selection";

type Storage = Pick<AccountStorageSummary, "plan" | "storageAddonCount" | "limitBytes" | "referralBonusBytes" | "usedBytes" | "reservedBytes">;

export type StorageUpgradeWindowProps = {
  app: "badger" | "parrot";
  language: ClientUiLanguage;
  kind: StorageUpgradeKind;
  /** What is being imported; empty when the library itself needs more room (a refused upload, a library over its plan) and with `busy`. */
  items: StorageUpgradeItem[];
  /**
   * The plan picked on a plans page, offered as it is: without it the window picks the plan from the storage. With
   * `quality` the plan was picked for its playback at the busiest times, and the window says so instead of the room.
   */
  chosen?: { plan: PaidPlanId; addonCount: number; billingPeriod: BillingPeriod; quality?: { title: string; body: string } };
  /** The `chosen` plan is a new account's first one: the window welcomes, and the paid screen leads to the apps (Badger through `onContinue`). */
  signUp?: { onParrot: () => void };
  /**
   * Busy servers refused, stopped or slowed a playback (STOR-BW-10): the window says so in the app's own words and offers
   * `plan`, or without it the cheapest paid plan that holds the library.
   */
  busy?: { title: string; body: string; plan?: PaidPlanId; onSeePlans: () => void };
  /**
   * Some of the `items` are videos above 1080p, which the account's plan does not take (INGS-QUAL-06): the window offers
   * the plan that does, Standard at least, or their 1080p version with the time this computer needs to make it.
   */
  above1080p?: {
    itemIds: string[];
    /** "4K", "2K", or both. */
    resolution: string;
    /** Ready to show ("about 25 minutes"); null when it could not be measured. */
    time: string | null;
    estimating: boolean;
    onImport1080p: () => void;
  };
  storage: Storage;
  pendingLocalBytes: number;
  /** The account's own period: yearly when it already pays by the year, else monthly. */
  billingPeriod: BillingPeriod;
  billing: BillingStatus | null;
  billingLoaded: boolean;
  api: PlanChangeApi;
  /** Offers the automatic plan (ACCT-SCALE-01) as the other way out, to an account with a saved card. */
  autoScale?: AutoScaleApi;
  getQuote: (input: { plan: PaidPlanId; billingPeriod: BillingPeriod; addonCount: number; skipFreeMonth?: boolean }) => Promise<CheckoutQuote>;
  /** The storage once the plan changed. */
  readStorage: () => Promise<AccountStorageSummary>;
  onPaymentReturn?: (listener: (paymentId: string) => void) => () => void;
  openInBrowser: (url: string) => void;
  /**
   * Draws Stancer's card form inside this window: the desktop apps' native view, or `"frame"` on the website. Without it
   * the form opens in the browser.
   */
  paymentView?: PaymentViewBridge | "frame";
  resultMessage: (result: PlanChangeResult) => string | null;
  unavailableMessage: (reason: PlanUnavailableReason) => string;
  /** `storage` is left out when it could not be read again after the upgrade. */
  onContinue: (ids: string[], choice: StorageUpgradeChoice, storage?: AccountStorageSummary) => void;
  /** The plan is active, the paid screen may still show: the page behind can already follow. */
  onPaid?: () => void;
  onCancel: () => void;
};

/** What was bought, kept as it was when paying: the account's own figures change under the window right after. */
type Purchase = {
  ids: string[];
  offer: PlanOffer;
  fromPlan: PlanId;
  fromSize: string;
  committedBytes: number;
  neededBytes: number;
  /** Nothing was paid: the referral free month started (ACCT-REF-03). */
  freeMonth: boolean;
};

/** The room before and after, side by side. */
const SizeBoxes = ({ from, to }: { from: { label: string; size: string }; to: { label: string; size: string } }) => (
  <div data-testid="import-quota-sizes" className="mb-[18px] flex items-stretch gap-3">
    <div className="flex-1 rounded-2xl bg-[hsl(231_18%_24%)] p-[18px]">
      <div className="text-[13.5px] text-[hsl(228_20%_80%)]">{from.label}</div>
      <div className="text-[30px] font-bold">{from.size}</div>
    </div>
    <div className="self-center text-2xl text-primary" aria-hidden>
      →
    </div>
    <div className="flex-1 rounded-2xl border border-primary/50 bg-primary/[0.12] p-[18px]">
      <div className="text-[13.5px] text-[hsl(228_20%_80%)]">{to.label}</div>
      <div className="text-[38px] font-bold leading-tight text-primary">{to.size}</div>
    </div>
  </div>
);

const Bar = ({ label, used, added, tone, text }: { label: string; used: number; added: number; tone: "over" | "good"; text: string }) => (
  <>
    <span className="truncate text-left">{label}</span>
    <span className="flex h-3.5 overflow-hidden rounded-[9px] bg-[hsl(231_18%_28%)]">
      <span className="h-full bg-[hsl(228_20%_62%)]" style={{ width: `${used}%` }} />
      <span
        className={cn(
          "h-full",
          tone === "good"
            ? "bg-primary"
            : "bg-[repeating-linear-gradient(45deg,hsl(0_80%_66%)_0_7px,hsl(0_65%_54%)_7px_14px)]",
        )}
        style={{ width: `${added}%` }}
      />
    </span>
    <span className={cn("text-right", tone === "good" ? "text-[hsl(150_60%_65%)]" : "text-[hsl(0_80%_76%)]")}>{text}</span>
  </>
);

/**
 * The upgrade offered when an import needs more room (INGS-QUOTA-01/02, PAR-QUOTA-01) or a plan that takes 4K
 * (INGS-QUAL-06), busy servers limit a playback (STOR-BW-10) or a plan is picked, for both desktop apps and the
 * website: what is missing, the plan that fixes it, the two boxes (WEB-LEGAL-18), and the payment in the same window.
 * A saved card is charged in one click (ACCT-PAY-14); otherwise Stancer's card form takes the window's place for the
 * offer.
 */
export const StorageUpgradeWindow = ({
  app,
  language,
  kind,
  items,
  chosen,
  signUp,
  busy,
  above1080p,
  storage,
  pendingLocalBytes,
  billingPeriod: accountPeriod,
  billing,
  billingLoaded,
  api,
  autoScale,
  getQuote,
  readStorage,
  onPaymentReturn,
  openInBrowser,
  paymentView,
  resultMessage,
  unavailableMessage,
  onContinue,
  onPaid,
  onCancel,
}: StorageUpgradeWindowProps) => {
  const text = storageUpgradeText(language);
  const noun = storageUpgradeNoun(language, kind);
  const size = (bytes: number) => formatLocalizedStorage(Math.max(0, bytes), language);
  const planSize = (choice: { plan: PlanId; addonCount: number }) => `${planStorageGb(choice)} ${storageUnitName("GB", language)}`;
  const money = (euros: number) => new Intl.NumberFormat(language, { style: "currency", currency: "EUR" }).format(euros);

  const [billingPeriod, setBillingPeriod] = useState(chosen?.billingPeriod ?? accountPeriod);
  const [activeIds, setActiveIds] = useState(() => new Set(items.map((item) => item.id)));
  /** The tick list's ticks; null while the offer shows. */
  const [ticked, setTicked] = useState<Set<string> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The bank refused the saved card in this window. */
  const [cardRefused, setCardRefused] = useState(false);
  /** The card given for the referral free month already had one (ACCT-REF-03): the window offers to pay today instead. */
  const [freeMonthCardUsed, setFreeMonthCardUsed] = useState(false);
  const [viewMode, setViewMode] = useState<"in-window" | "failed" | "external">("in-window");
  const [viewEvent, setViewEvent] = useState<PaymentViewEvent | null>(null);
  /** The plan is paid and the storage is being read again. */
  const [finishing, setFinishing] = useState(false);
  const [paid, setPaid] = useState<{ purchase: Purchase; storage?: AccountStorageSummary } | null>(null);
  /** The automatic plan was turned on from this window; `billing` still says off. */
  const [autoScaleOn, setAutoScaleOn] = useState(false);
  /** This payment went through the card form, not straight to the saved card. */
  const pageOpened = useRef(false);

  const change = usePlanChange({
    api,
    openUrl: (url) => {
      pageOpened.current = true;
      if (!paymentView) openInBrowser(url);
    },
    onPaymentReturn,
  });

  const active = items.filter((item) => activeIds.has(item.id));
  const quota = evaluateImportQuota({ items: active, storage, pendingLocalBytes, billingPeriod });
  const room = items.length === 0;
  const tight = !room && quota.verdict === "high-usage";
  // With nothing to import, a library that already fits is still offered more room than it has.
  const fitting = room && (quota.smallestFittingPlan?.limitBytes ?? 0) <= (storage.limitBytes ?? Infinity) ? null : quota.smallestFittingPlan;
  const enoughRoomAnd4k = quota.smallestFittingPlan && planTakesAbove1080p(quota.smallestFittingPlan.plan) ? quota.smallestFittingPlan : null;
  const picked =
    chosen ??
    (busy?.plan ? { plan: busy.plan, addonCount: 0 } : null) ??
    (above1080p ? (enoughRoomAnd4k ?? { plan: "tier2" as const, addonCount: 0 }) : null);
  const offer: PlanOffer | null = picked
    ? { ...picked, limitBytes: planLimitBytes(picked) + (storage.referralBonusBytes ?? 0), monthlyPrice: planMonthlyPrice(picked, billingPeriod), billingPeriod }
    : tight
      ? quota.nextPlan
      : (fitting ?? (room ? quota.nextPlan : null));

  const action = offer ? resolvePlanAction(offer.plan, billing) : null;
  const canQuote = billing?.provider === "stancer" && action !== null && action.kind !== "unavailable";
  const [quoteRound, setQuoteRound] = useState(0);
  const quoteKey = canQuote && offer ? `${offer.plan}/${offer.addonCount}/${billingPeriod}/${freeMonthCardUsed ? "pay-today" : "any"}/${quoteRound}` : null;
  const [quoted, setQuoted] = useState<{ key: string; quote: CheckoutQuote | null } | null>(null);
  const getQuoteRef = useRef(getQuote);
  useEffect(() => {
    getQuoteRef.current = getQuote;
  });
  const quotePlan = offer?.plan;
  const quoteAddons = offer?.addonCount ?? 0;
  useEffect(() => {
    if (!quoteKey || !quotePlan || quotePlan === "free") return;
    let live = true;
    getQuoteRef.current({ plan: quotePlan, billingPeriod, addonCount: quoteAddons, ...(freeMonthCardUsed ? { skipFreeMonth: true } : {}) }).then(
      (quote) => {
        if (live) setQuoted({ key: quoteKey, quote });
      },
      (error: unknown) => {
        console.warn("[storage-upgrade] no quote, showing the list price", { key: quoteKey, error: String(error) });
        if (live) setQuoted({ key: quoteKey, quote: null });
      },
    );
    return () => {
      live = false;
    };
  }, [quoteKey, quotePlan, quoteAddons, billingPeriod, freeMonthCardUsed]);
  const quoteLoading = quoteKey !== null && quoted?.key !== quoteKey;
  const quote = quoteKey !== null && quoted?.key === quoteKey ? quoted.quote : null;

  const consent = useDesktopCheckoutConsent({ language, billing, paid: true, testIdPrefix: "import-quota", plain: true });

  if (!offer) return null;

  const state = change.state;
  const waiting = state.phase === "waiting" ? state : null;
  const working = state.phase === "working" || finishing;
  const step = paid ? "paid" : waiting ? "card" : ticked ? "choose" : "offer";
  const locked = working || step === "card";

  const committedBytes = storage.usedBytes + storage.reservedBytes + Math.max(0, pendingLocalBytes);
  const currentPlan: PlanId = isPlanId(storage.plan) ? storage.plan : "free";
  const currentChoice = { plan: currentPlan, addonCount: currentPlan === "tier3" ? storage.storageAddonCount : 0 };
  const planName = PLAN_CONFIG[offer.plan].title;
  // An account opened before Free went to 10 GB keeps its 20 GB (ACCT-FREE-01): Free's size is the account's own,
  // without the referral space, which every plan gets (ACCT-REF-02).
  const currentGb =
    currentPlan === "free" && storage.limitBytes !== null
      ? Math.round((storage.limitBytes - (storage.referralBonusBytes ?? 0)) / (planLimitBytes(currentChoice) / planStorageGb(currentChoice)))
      : planStorageGb(currentChoice);
  const currentSize = `${currentGb} ${storageUnitName("GB", language)}`;
  const grows = planStorageGb(offer) > currentGb;

  const names = (of: StorageUpgradeItem[]) => {
    const known = of.flatMap((item) => (item.name ? [item.name] : []));
    if (known.length === of.length && known.length <= 3) return new Intl.ListFormat(language, { type: "conjunction" }).format(known);
    return of.length === 1 ? noun("this") : noun("these", of.length);
  };
  const importLabel = (of: StorageUpgradeItem[]) =>
    text("import", { names: of.length === 1 ? (of[0]?.name ?? noun("one")) : noun("many", of.length) });
  const one = active.length === 1;
  const over1080p = active.filter((item) => above1080p?.itemIds.includes(item.id));

  const title = (() => {
    if (busy) return busy.title;
    if (above1080p) {
      return text(over1080p.length === 1 ? "titleAbove1080pOne" : "titleAbove1080pMany", {
        names: names(over1080p),
        resolution: above1080p.resolution,
      });
    }
    if (signUp) return text("signUpTitle", { plan: planName });
    if (chosen?.quality) return chosen.quality.title;
    if (chosen) {
      if (!grows) return text("payTitle", { plan: planName });
      const times = planStorageGb(offer) / currentGb;
      return Number.isInteger(times) ? text("timesRoom", { n: storageUpgradeNumber(language, times) }) : text("moreRoom");
    }
    if (room) return text(app === "parrot" ? "titleMusic" : "titleRoom");
    if (app === "parrot") return text(tight ? "titleTightMusic" : "titleMusic");
    if (tight) return text(one ? "titleTightOne" : "titleTightMany", { names: names(active) });
    if (one) return text("titleHome", { names: names(active) });
    return text("titleGap", { n: storageUpgradeNumber(language, active.length), great: noun("great", active.length) });
  })();
  const body = (() => {
    if (busy) return busy.body;
    if (above1080p) {
      return text(over1080p.length === 1 ? "bodyAbove1080pOne" : "bodyAbove1080pMany", {
        current: PLAN_CONFIG[currentPlan].title,
        plan: planName,
      });
    }
    if (signUp) return text("signUpBody", { size: planSize(offer) });
    if (chosen?.quality) return chosen.quality.body;
    if (chosen) return grows ? text("fromTo", { from: currentSize, to: planSize(offer) }) : text("holds", { plan: planName, size: planSize(offer) });
    if (room) return text("bodyRoom", { used: size(committedBytes), plan: planName, limit: planSize(offer) });
    if (tight) {
      return text(one ? "bodyTightOne" : "bodyTightMany", {
        percent: storageUsedPercent(committedBytes + quota.neededBytes, storage.limitBytes ?? 0),
        left: size(quota.spaceLeftAfterBytes),
      });
    }
    const vars = { names: names(active), needed: size(quota.neededBytes), left: size(quota.spaceLeftBytes) };
    if (!one) return text("bodyNeedsMany", vars);
    return text(app === "badger" ? "bodyNeedsIt" : "bodyNeedsOne", vars);
  })();

  const share = (bytes: number, limit: number) => Math.min(100, Math.max(0, (bytes / limit) * 100));

  const firstPurchase = quote ? quote.kind === "first" : !billing?.subscription?.live;
  const period = quote?.renewal.billingPeriod ?? billingPeriod;
  const yearly = period === "annual";
  const founder = Boolean(billing?.founder);
  const lasting = quote ? quote.renewal.amountCents / 100 : yearly ? planYearlyPrice(offer, founder) : planMonthlyPrice(offer, "monthly", founder);
  const todayCents = quote && (quote.kind === "upgrade" || quote.amountCents !== quote.renewal.amountCents) ? quote.amountCents : null;
  const freeMonth = quote?.referralBenefit === "free_month";
  // A card the bank refused, here or for the automatic plan (ACCT-SCALE-03), is not charged again: the card form opens.
  const needsOtherCard = cardRefused || Boolean(billing?.autoScale?.declined);
  const refusedCard = quote?.card ?? billing?.subscription?.card;
  const refusedText = refusedCard ? text("cardRefused", { last4: refusedCard.last4 }) : text("cardRefusedPlain");
  const chargedCard = !needsOtherCard && quote?.card && quote.amountCents > 0 ? quote.card : null;
  // Rounded down, so the saving is never overstated.
  const savePercent = Math.floor((1 - planYearlyPrice(offer) / (planMonthlyPrice(offer, "monthly") * 12)) * 100);

  const firstPerk = busy || chosen?.quality
    ? text("perkBusy")
    : signUp || above1080p
      ? text(planTakesAbove1080p(offer.plan) ? "perk4k" : "perk1080p")
      : room
        ? text("perkRoom")
        : noun(one ? "roomOne" : "roomMany");

  const payLabel = (() => {
    if (freeMonth) return text("startFreeMonth");
    if (billing?.provider !== "stancer" || quote?.amountCents === 0) return text("upgradeTo", { plan: planName });
    if (quote && chargedCard) return text("payCard", { price: money(quote.amountCents / 100), last4: chargedCard.last4 });
    if (quote && freeMonthCardUsed) return text("payToday", { price: money(quote.amountCents / 100) });
    if (signUp) return text("toCard");
    return text(yearly ? "upgradeYear" : "upgradeMonth", { price: money(lasting) });
  })();

  const upgrade = async () => {
    const purchase: Purchase = {
      ids: active.map((item) => item.id),
      offer,
      fromPlan: currentPlan,
      fromSize: currentSize,
      committedBytes,
      neededBytes: quota.neededBytes,
      freeMonth,
    };
    const request = {
      plan: offer.plan,
      billingPeriod,
      addonCount: offer.addonCount,
      lang: paymentPageLang(language),
      consent: consent.consent,
      ...(freeMonthCardUsed ? { skipFreeMonth: true } : {}),
    };
    setNotice(null);
    setViewMode(paymentView ? "in-window" : "external");
    setViewEvent(null);
    pageOpened.current = false;
    console.info("[storage-upgrade] upgrading", { plan: offer.plan, billingPeriod, items: purchase.ids.length, savedCard: chargedCard !== null, freeMonth, freeMonthCardUsed });
    let result = await change.run(chargedCard && quote ? { ...request, savedCardAmountCents: quote.amountCents } : request, billing);
    if (result.kind === "refused" && chargedCard && !pageOpened.current) {
      // The bank's "no" came late, with no card form open yet: open it now, in the same click.
      setCardRefused(true);
      result = await change.run(request, billing);
    }
    if (result.kind === "changed" || result.kind === "paid") {
      setFinishing(true);
      let fresh: AccountStorageSummary | undefined;
      try {
        fresh = await readStorage();
      } catch (error) {
        console.warn("[storage-upgrade] storage unreadable after the upgrade", { error: String(error) });
      }
      setFinishing(false);
      consent.reset();
      (onPaid ?? announcePlanChanged)();
      if (chosen || busy || pageOpened.current) setPaid({ purchase, storage: fresh });
      else onContinue(purchase.ids, "upgraded", fresh);
      return;
    }
    if (result.kind === "stopped") return;
    if (result.kind === "refused" && result.reason === "referral_card_used") {
      console.info("[storage-upgrade] this card already had a free month, offering to pay today");
      setFreeMonthCardUsed(true);
      return;
    }
    if (result.kind === "error" && result.code === "amount_changed") {
      setNotice(text("priceChanged"));
      setQuoteRound((round) => round + 1);
      return;
    }
    setNotice(result.kind === "unavailable" ? unavailableMessage(result.reason) : resultMessage(result));
  };

  const offersAutoScale =
    autoScale !== undefined &&
    !chosen &&
    !busy &&
    !above1080p &&
    !autoScaleOn &&
    autoScaleAvailable(billing) &&
    billing?.autoScale === null &&
    Boolean(billing.subscription?.card) &&
    action?.kind !== "unavailable";

  const turnOnAutoScale = async (auto: AutoScaleApi) => {
    const ids = active.map((item) => item.id);
    setNotice(null);
    setFinishing(true);
    try {
      console.info("[storage-upgrade] turning the automatic plan on", { billingPeriod, items: ids.length });
      await auto.setAutoScale({ enabled: true, billingPeriod, ...consent.consent });
      setAutoScaleOn(true);
      const { result } = await auto.makeAutoScaleRoom(quota.neededBytes + Math.max(0, pendingLocalBytes));
      console.info("[storage-upgrade] automatic plan on", { result });
      (onPaid ?? announcePlanChanged)();
      if (result === "declined") {
        setCardRefused(true);
        return;
      }
      if (result === "unavailable" || result === "off") {
        setNotice(text("autoScaleNoRoom"));
        return;
      }
      const fresh = await readStorage().catch((error: unknown) => {
        console.warn("[storage-upgrade] storage unreadable after the automatic plan", { error: String(error) });
        return undefined;
      });
      onContinue(ids, "upgraded", fresh);
    } catch (error) {
      console.warn("[storage-upgrade] automatic plan not turned on", { error: error instanceof Error ? error.message : String(error) });
      setNotice(autoPlanText(language)("failed"));
    } finally {
      setFinishing(false);
    }
  };

  const close = () => {
    if (working) return;
    if (paid) {
      onContinue(paid.purchase.ids, "upgraded", paid.storage);
      return;
    }
    if (waiting) change.stop();
    onCancel();
  };

  const renderOffer = () => (
    <>
      {chosen ? (
        grows &&
        !signUp && (
          <SizeBoxes
            from={{ label: text("now", { plan: PLAN_CONFIG[currentPlan].title }), size: currentSize }}
            to={{ label: text("onPlan", { plan: planName }), size: planSize(offer) }}
          />
        )
      ) : busy || above1080p ? null : (
        <div data-testid="import-quota-summary" className="mb-[18px] grid grid-cols-[70px_1fr_145px] items-center gap-x-3 gap-y-2.5 text-[13.5px]">
          <Bar
            label={PLAN_CONFIG[currentPlan].title}
            used={share(committedBytes, storage.limitBytes ?? 1)}
            added={tight ? share(quota.neededBytes, storage.limitBytes ?? 1) : 100 - share(committedBytes, storage.limitBytes ?? 1)}
            tone="over"
            text={text("left", { size: size(tight ? quota.spaceLeftAfterBytes : quota.spaceLeftBytes) })}
          />
          <Bar
            label={planName}
            used={share(committedBytes, offer.limitBytes)}
            added={share(quota.neededBytes, offer.limitBytes)}
            tone="good"
            text={text(room ? "left" : one ? "leftAfterOne" : "leftAfterMany", { size: size(offer.limitBytes - committedBytes - quota.neededBytes) })}
          />
        </div>
      )}
      {firstPurchase && !chosen && (
        <div className="mx-auto mb-3.5 flex w-fit rounded-xl bg-[hsl(231_18%_26%)] p-1 text-sm">
          {(["monthly", "annual"] as const).map((value) => (
            <button
              key={value}
              type="button"
              data-testid={`import-quota-period-${value}`}
              aria-pressed={billingPeriod === value}
              disabled={working}
              onClick={() => {
                setBillingPeriod(value);
                setFreeMonthCardUsed(false);
                setNotice(null);
              }}
              className={cn("rounded-[9px] px-4 py-[7px]", billingPeriod === value ? "bg-primary font-bold text-[hsl(231_40%_10%)]" : "text-[hsl(228_20%_80%)]")}
            >
              {value === "monthly" ? text("monthly") : `${text("yearly")} · ${text("save", { percent: savePercent })}`}
            </button>
          ))}
        </div>
      )}
      <div data-testid="import-quota-offer" data-plan={offer.plan} className="rounded-2xl border border-primary/45 bg-primary/10 px-5 py-4 text-left">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-[19px] font-bold">{planName}</div>
            <div className="max-w-[290px] text-[13.5px] text-[hsl(228_20%_80%)]">
              {yearly
                ? text("paidYearly", { size: planSize(offer), price: money(lasting / 12) })
                : text("renewsMonthly", { size: planSize(offer) })}
            </div>
          </div>
          <div className="whitespace-nowrap text-[34px] font-bold leading-none text-primary">
            {money(lasting)}
            <span className="ml-1 text-[15px] font-normal">{text(yearly ? "perYear" : "perMonth")}</span>
          </div>
        </div>
        {todayCents !== null && quote && (
          <div data-testid="import-quota-today" className="mt-3 flex justify-between gap-4 border-t border-primary/30 pt-3 text-[14.5px]">
            {/* A move up is paid for the rest of the period already running, even when the plan picked is billed by the other one (ACCT-PLAN-12). */}
            <span>{text(quote.kind !== "upgrade" ? "today" : accountPeriod === "annual" ? "todayYear" : "todayMonth")}</span>
            <b>{money(todayCents / 100)}</b>
          </div>
        )}
        {quote?.referralBenefit && (
          <p data-testid="import-quota-gift" className="mt-2 text-[13.5px] text-[hsl(150_60%_65%)]">
            {text(freeMonth ? "freeMonthGift" : "yearlyGift", { price: money(lasting) })}
          </p>
        )}
      </div>
      {app === "badger" && firstPurchase && (
        <ul className="mt-3.5 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[13.5px]">
          {[firstPerk, text("perkProfiles"), text(freeMonth ? "perkCancelFree" : "perkGuarantee")].map((perk) => (
            <li key={perk} className="flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-primary" aria-hidden />
              {perk}
            </li>
          ))}
        </ul>
      )}
      {paymentsNotOpen(billing) && <p className="mt-3 text-[13.5px] text-[hsl(228_20%_80%)]">{text("prelaunch")}</p>}
      {consent.boxes && <div className="mt-4">{consent.boxes}</div>}
      {billingLoaded && action?.kind === "unavailable" && (
        <p data-testid="import-quota-upgrade-unavailable" className="mt-3 text-[13.5px] text-[hsl(228_20%_80%)]">
          {unavailableMessage(action.reason)}
        </p>
      )}
      {needsOtherCard && (
        <p role="alert" data-testid="import-quota-card-refused" className="mt-3 text-[13.5px] text-[hsl(0_80%_76%)]">
          {refusedText}
        </p>
      )}
      {freeMonthCardUsed && (
        <p role="alert" data-testid="import-quota-free-month-card-used" className="mt-3 text-[13.5px]">
          {text("cardUsed")}
        </p>
      )}
      {notice && (
        <p role="alert" data-testid="import-quota-error" className="mt-3 text-[13.5px] text-[hsl(0_80%_76%)]">
          {notice}
        </p>
      )}
      <MainButton
        testId="import-quota-upgrade"
        disabled={!billingLoaded || action?.kind === "unavailable" || quoteLoading || working || !consent.ready}
        onClick={() => void upgrade()}
      >
        {working && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {working ? text("working") : payLabel}
      </MainButton>
      {freeMonthCardUsed && (
        <SecondButton
          testId="import-quota-other-card"
          disabled={working}
          onClick={() => {
            setFreeMonthCardUsed(false);
            setNotice(null);
          }}
        >
          {text("otherCard")}
        </SecondButton>
      )}
      {offersAutoScale && (
        <SecondButton testId="import-quota-auto-scale" disabled={working || !consent.ready} onClick={() => void turnOnAutoScale(autoScale)}>
          {text("autoScale")}
        </SecondButton>
      )}
      {busy ? (
        <div className="mx-auto flex w-fit gap-4">
          <SecondButton testId="import-quota-cancel" disabled={working} onClick={onCancel}>
            {text("notNow")}
          </SecondButton>
          <SecondButton testId="import-quota-see-plans" disabled={working} onClick={busy.onSeePlans}>
            {text("seePlans")}
          </SecondButton>
        </div>
      ) : above1080p ? (
        <SecondButton testId="import-quota-1080p" disabled={working} onClick={above1080p.onImport1080p}>
          {above1080p.estimating
            ? `${text("import1080p")} · ${text("estimating")}`
            : above1080p.time
              ? `${text("import1080p")} · ${above1080p.time}`
              : text("import1080p")}
        </SecondButton>
      ) : tight ? (
        <SecondButton testId="import-quota-continue" disabled={working} onClick={() => onContinue(active.map((item) => item.id), "current-plan")}>
          {text("continueWith", { plan: PLAN_CONFIG[currentPlan].title })}
        </SecondButton>
      ) : items.length > 1 ? (
        <SecondButton testId="import-quota-choose" disabled={working} onClick={() => setTicked(new Set(activeIds))}>
          {text("chooseItems")}
        </SecondButton>
      ) : (
        <SecondButton testId="import-quota-cancel" disabled={working} onClick={onCancel}>
          {text(signUp ? "otherPlan" : "notNow")}
        </SecondButton>
      )}
    </>
  );

  const renderChoose = (ticks: Set<string>) => {
    const kept = items.filter((item) => ticks.has(item.id));
    const keptQuota = evaluateImportQuota({ items: kept, storage, pendingLocalBytes, billingPeriod });
    const fits = keptQuota.verdict !== "does-not-fit";
    return (
      <>
        <ul className="max-h-[260px] space-y-1 overflow-y-auto rounded-2xl bg-[hsl(231_18%_24%)] p-2 text-left text-sm">
          {items.map((item) => (
            <li key={item.id}>
              <label data-testid="import-quota-item" data-item-id={item.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-foreground/5">
                <input
                  type="checkbox"
                  checked={ticks.has(item.id)}
                  onChange={(event) => {
                    const next = new Set(ticks);
                    if (event.target.checked) next.add(item.id);
                    else next.delete(item.id);
                    setTicked(next);
                  }}
                  className="h-4 w-4 shrink-0 accent-primary"
                />
                <span className="min-w-0 flex-1 truncate">{item.name ?? item.label}</span>
                <span className="shrink-0 text-[hsl(228_20%_80%)]">{size(item.bytes)}</span>
              </label>
            </li>
          ))}
        </ul>
        <p data-testid="import-quota-selection-total" className={cn("mt-3 text-[13.5px]", fits ? "text-[hsl(228_20%_80%)]" : "text-[hsl(0_80%_76%)]")}>
          {text("selected", { selected: size(keptQuota.neededBytes), left: size(keptQuota.spaceLeftAfterBytes) })}
        </p>
        {fits ? (
          <MainButton testId="import-quota-import-selected" disabled={kept.length === 0} onClick={() => onContinue(kept.map((item) => item.id), "selection")}>
            {importLabel(kept.length === 0 ? items : kept)}
          </MainButton>
        ) : (
          <MainButton
            testId="import-quota-see-plan"
            onClick={() => {
              setActiveIds(ticks);
              setTicked(null);
            }}
          >
            {text("seePlan")}
          </MainButton>
        )}
        <SecondButton testId="import-quota-back" onClick={() => setTicked(null)}>
          {text("back")}
        </SecondButton>
      </>
    );
  };

  const renderCard = ({ url, savedCardRefused, embeddedPage }: Extract<PlanChangeState, { phase: "waiting" }>) => {
    const checking = url === null || viewEvent === "returned";
    const onViewEvent = (event: PaymentViewEvent) => {
      console.info("[storage-upgrade] card form", { event });
      setViewEvent(event);
      if (event === "returned") change.checkNow();
      if (event === "failed") setViewMode("failed");
    };
    const viewClass =
      "h-[min(660px,calc(100vh-390px))] w-full bg-[hsl(231_18%_24%)] [@media(max-height:1049px)]:h-[min(660px,calc(100vh-211px))]";
    const loading = viewEvent === null && (
      <span className="flex items-center gap-3 text-sm">
        <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
        {text("loadingCard")}
      </span>
    );
    return (
      <>
        {(savedCardRefused || needsOtherCard) && (
          <p role="alert" data-testid="import-quota-card-refused" className="-mt-3 mb-2 text-[13.5px] text-[hsl(0_80%_76%)]">
            {refusedText}
          </p>
        )}
        {checking ? (
          <div data-testid="import-quota-checking" className="flex items-center justify-center gap-3 py-16 text-[15px]">
            <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
            {text("checking")}
          </div>
        ) : paymentView && viewMode === "in-window" ? (
          embeddedPage ? (
            <EmbeddedPayment page={embeddedPage} onEvent={onViewEvent} className={viewClass}>
              {loading}
            </EmbeddedPayment>
          ) : paymentView === "frame" ? (
            <PaymentFrame url={url} title={text("payTitle", { plan: planName })} onEvent={onViewEvent} className={viewClass}>
              {loading}
            </PaymentFrame>
          ) : (
            <PaymentViewArea bridge={paymentView} url={url} onEvent={onViewEvent} className={viewClass}>
              {loading}
            </PaymentViewArea>
          )
        ) : embeddedPage ? (
          <>
            <p role="alert" className="py-6 text-[15px]">
              {text("formBlocked")}
            </p>
            <MainButton
              testId="import-quota-form-retry"
              onClick={() => {
                setViewEvent(null);
                setViewMode("in-window");
              }}
            >
              {text("tryAgain")}
            </MainButton>
          </>
        ) : viewMode === "failed" ? (
          <>
            <p role="alert" className="py-6 text-[15px]">
              {text("viewFailed")}
            </p>
            <MainButton
              testId="import-quota-pay-in-browser"
              onClick={() => {
                openInBrowser(url);
                setViewMode("external");
              }}
            >
              {text("openBrowser")}
            </MainButton>
          </>
        ) : (
          <>
            <div data-testid="import-quota-payment-waiting" className="flex items-center justify-center gap-3 py-8 text-[15px]">
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden />
              {text("external")}
            </div>
            <MainButton testId="import-quota-payment-reopen" onClick={() => openInBrowser(url)}>
              {text("reopen")}
            </MainButton>
          </>
        )}
        <SecondButton testId="import-quota-payment-stop" onClick={change.stop}>
          {text("back")}
        </SecondButton>
      </>
    );
  };

  const renderPaid = ({ purchase, storage: fresh }: { purchase: Purchase; storage?: AccountStorageSummary }) => {
    const bought = items.filter((item) => purchase.ids.includes(item.id));
    const { limitBytes } = purchase.offer;
    const before = { label: text("before", { plan: PLAN_CONFIG[purchase.fromPlan].title }), size: purchase.fromSize };
    const now = { label: text("now", { plan: PLAN_CONFIG[purchase.offer.plan].title }), size: planSize(purchase.offer) };
    if (signUp) {
      return (
        <>
          <SizeBoxes from={before} to={now} />
          <MainButton testId="import-quota-paid-import" onClick={() => onContinue(purchase.ids, "upgraded", fresh)}>
            {text("getBadger")}
          </MainButton>
          <SecondButton testId="import-quota-paid-parrot" onClick={signUp.onParrot}>
            {text("getParrot")}
          </SecondButton>
        </>
      );
    }
    if (busy) {
      return (
        <>
          <SizeBoxes from={before} to={now} />
          <MainButton testId="import-quota-paid-import" onClick={() => onContinue(purchase.ids, "upgraded", fresh)}>
            {text("done")}
          </MainButton>
        </>
      );
    }
    return (
      <>
        {!chosen && <SizeBoxes from={before} to={now} />}
        <div className="flex h-3.5 overflow-hidden rounded-[9px] bg-[hsl(231_18%_28%)]">
          <span className="h-full bg-[hsl(228_20%_62%)]" style={{ width: `${share(purchase.committedBytes, limitBytes)}%` }} />
          <span className="h-full bg-primary" style={{ width: `${share(purchase.neededBytes, limitBytes)}%` }} />
        </div>
        <div className={cn("mt-2 flex gap-4 text-[13.5px]", room && !chosen ? "justify-end" : "justify-between")}>
          {chosen && <span>{text("used", { size: size(purchase.committedBytes) })}</span>}
          {!room && <span className="truncate">{`${names(bought)}, ${size(purchase.neededBytes)}`}</span>}
          <span className="shrink-0 text-[hsl(150_60%_65%)]">
            {text(room ? "left" : bought.length === 1 ? "leftAfterOne" : "leftAfterMany", {
              size: size(limitBytes - purchase.committedBytes - purchase.neededBytes),
            })}
          </span>
        </div>
        <MainButton testId="import-quota-paid-import" onClick={() => onContinue(purchase.ids, "upgraded", fresh)}>
          {room ? text(chosen ? "backToAccount" : "done") : importLabel(bought)}
        </MainButton>
      </>
    );
  };

  const heading = (): { title: string; body: string } => {
    if (paid) {
      const bought = items.filter((item) => paid.purchase.ids.includes(item.id));
      const plan = { plan: PLAN_CONFIG[paid.purchase.offer.plan].title, size: planSize(paid.purchase.offer) };
      if (signUp) return { title: text(paid.purchase.freeMonth ? "freeStarted" : "welcomeTitle"), body: text("welcomeBody", plan) };
      if (busy) return { title: text("paidBusy"), body: text("paidBusyBody", plan) };
      if (chosen) return { title: text("ready", plan), body: text("readyBody") };
      if (paid.purchase.freeMonth) return { title: text("freeStarted"), body: text(app === "parrot" ? "paidBodyMusic" : "paidBodyFilms", plan) };
      if (app === "parrot") return { title: text("paidMusic"), body: text("paidBodyMusic", plan) };
      if (room) return { title: text("paidRoom"), body: text("paidBodyFilms", plan) };
      return {
        title: text(bought.length === 1 ? "paidOne" : "paidMany", { names: bought.length > 2 ? noun("all", bought.length) : names(bought) }),
        body: text("paidBodyFilms", plan),
      };
    }
    if (step === "card") {
      const vars = { price: money(lasting), today: money((todayCents ?? 0) / 100) };
      const key = todayCents !== null ? (yearly ? "payTodayYear" : "payTodayMonth") : yearly ? "payYear" : "payMonth";
      return { title: freeMonth ? text("startFreeMonth") : text("payTitle", { plan: planName }), body: viewEvent === "bank-check" ? text("bankCheck") : text(key, vars) };
    }
    if (step === "choose") return { title: text("chooseItems"), body: text("chooseBody", { left: size(quota.spaceLeftBytes) }) };
    return { title, body };
  };
  const { title: headTitle, body: headBody } = heading();

  return (
    <UpgradeWindowFrame
      app={app}
      testIdPrefix="import-quota"
      mode={room ? "room" : tight ? "high-usage" : one ? "single" : "batch"}
      step={step}
      title={headTitle}
      body={headBody}
      closeLabel={text("close")}
      closeDisabled={working}
      locked={locked}
      card={step === "card"}
      onClose={close}
    >
      {paid
        ? renderPaid(paid)
        : waiting
          ? renderCard(waiting)
          : ticked
            ? renderChoose(ticked)
            : renderOffer()}
    </UpgradeWindowFrame>
  );
};
