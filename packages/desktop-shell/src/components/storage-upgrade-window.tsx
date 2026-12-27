import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Loader2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, cn } from "@space/ui";
import type { AccountStorageSummary, CheckoutQuote } from "@space/shared/api";
import {
  paymentPageLang,
  paymentsNotOpen,
  resolvePlanAction,
  type BillingStatus,
  type PaidPlanId,
  type PlanChangeApi,
  type PlanChangeResult,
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
import badgerWave from "../assets/badger-wave.webp";
import parrotSit from "../assets/parrot-sit.webp";
import { usePlanChange } from "../hooks/usePlanChange";
import type { PaymentViewBridge, PaymentViewEvent } from "../main-shell/paymentViewBridge";
import { useDesktopCheckoutConsent } from "./desktop-checkout-consent";
import { PaymentFrame } from "./payment-frame";
import { PaymentViewArea } from "./payment-view-area";
import { storageUpgradeNoun, storageUpgradeNumber, storageUpgradeText, type StorageUpgradeKind } from "./storage-upgrade-strings";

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

type Storage = Pick<AccountStorageSummary, "plan" | "storageAddonCount" | "limitBytes" | "usedBytes" | "reservedBytes">;

export type StorageUpgradeWindowProps = {
  app: "badger" | "parrot";
  language: ClientUiLanguage;
  kind: StorageUpgradeKind;
  /** What is being imported; empty when the library itself needs more room (a refused upload, a library over its plan). */
  items: StorageUpgradeItem[];
  /** The plan picked on a plans page, offered as it is: without it the window picks the plan from the storage. */
  chosen?: { plan: PaidPlanId; addonCount: number; billingPeriod: BillingPeriod };
  /** The `chosen` plan is a new account's first one: the window welcomes, and the paid screen leads to the apps (Badger through `onContinue`). */
  signUp?: { onParrot: () => void };
  storage: Storage;
  pendingLocalBytes: number;
  /** The account's own period: yearly when it already pays by the year, else monthly. */
  billingPeriod: BillingPeriod;
  billing: BillingStatus | null;
  billingLoaded: boolean;
  api: PlanChangeApi;
  getQuote: (input: { plan: PaidPlanId; billingPeriod: BillingPeriod; addonCount: number }) => Promise<CheckoutQuote>;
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

const MainButton = ({ testId, disabled, onClick, children }: { testId: string; disabled?: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    data-testid={testId}
    disabled={disabled}
    onClick={onClick}
    className="mt-4 flex w-full items-center justify-center gap-2 rounded-[14px] bg-primary p-[15px] text-[17px] font-bold text-[hsl(231_40%_10%)] shadow-[0_8px_26px_hsl(var(--primary)/0.3)] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-default disabled:opacity-[0.38] disabled:hover:brightness-100"
  >
    {children}
  </button>
);

const SecondButton = ({ testId, disabled, onClick, children }: { testId: string; disabled?: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    data-testid={testId}
    disabled={disabled}
    onClick={onClick}
    className="mx-auto mt-3.5 block rounded px-3 text-[14.5px] text-[hsl(228_20%_80%)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
  >
    {children}
  </button>
);

/**
 * The upgrade offered when an import needs more room (INGS-QUOTA-01/02, PAR-QUOTA-01) or a plan is picked, for both
 * desktop apps and the website: what is missing, the plan that fixes it, the two boxes (WEB-LEGAL-18), and the payment
 * in the same window. A saved card is charged in one click (ACCT-PAY-14); otherwise Stancer's card form takes the
 * window's place for the offer.
 */
export const StorageUpgradeWindow = ({
  app,
  language,
  kind,
  items,
  chosen,
  signUp,
  storage,
  pendingLocalBytes,
  billingPeriod: accountPeriod,
  billing,
  billingLoaded,
  api,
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
  const [cardRefused, setCardRefused] = useState(false);
  const [viewMode, setViewMode] = useState<"in-window" | "failed" | "external">("in-window");
  const [viewEvent, setViewEvent] = useState<PaymentViewEvent | null>(null);
  /** The plan is paid and the storage is being read again. */
  const [finishing, setFinishing] = useState(false);
  const [paid, setPaid] = useState<{ purchase: Purchase; storage?: AccountStorageSummary } | null>(null);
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
  const offer: PlanOffer | null = chosen
    ? { ...chosen, limitBytes: planLimitBytes(chosen), monthlyPrice: planMonthlyPrice(chosen, billingPeriod), billingPeriod }
    : tight
      ? quota.nextPlan
      : (fitting ?? (room ? quota.nextPlan : null));

  const action = offer ? resolvePlanAction(offer.plan, billing) : null;
  const canQuote = billing?.provider === "stancer" && action !== null && action.kind !== "unavailable";
  const [quoteRound, setQuoteRound] = useState(0);
  const quoteKey = canQuote && offer ? `${offer.plan}/${offer.addonCount}/${billingPeriod}/${quoteRound}` : null;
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
    getQuoteRef.current({ plan: quotePlan, billingPeriod, addonCount: quoteAddons }).then(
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
  }, [quoteKey, quotePlan, quoteAddons, billingPeriod]);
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
  // An account opened before Free went to 10 GB keeps its 20 GB (ACCT-FREE-01): Free's size is the account's own.
  const currentGb =
    currentPlan === "free" && storage.limitBytes !== null
      ? Math.round(storage.limitBytes / (planLimitBytes(currentChoice) / planStorageGb(currentChoice)))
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

  const title = (() => {
    if (signUp) return text("signUpTitle", { plan: planName });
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
    if (signUp) return text("signUpBody", { size: planSize(offer) });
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
  const chargedCard = quote?.card && quote.amountCents > 0 ? quote.card : null;
  // Rounded down, so the saving is never overstated.
  const savePercent = Math.floor((1 - planYearlyPrice(offer) / (planMonthlyPrice(offer, "monthly") * 12)) * 100);

  // Only Standard and Scale take videos above 1080p (INGS-QUAL-06).
  const takes4k = offer.plan === "tier2" || offer.plan === "tier3";
  const firstPerk = signUp ? text(takes4k ? "perk4k" : "perk1080p") : room ? text("perkRoom") : noun(one ? "roomOne" : "roomMany");

  const payLabel = (() => {
    if (billing?.provider !== "stancer" || quote?.amountCents === 0) return text("upgradeTo", { plan: planName });
    if (quote && chargedCard) return text("payCard", { price: money(quote.amountCents / 100), last4: chargedCard.last4 });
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
    };
    const request = {
      plan: offer.plan,
      billingPeriod,
      addonCount: offer.addonCount,
      lang: paymentPageLang(language),
      consent: consent.consent,
    };
    setNotice(null);
    setCardRefused(false);
    setViewMode(paymentView ? "in-window" : "external");
    setViewEvent(null);
    pageOpened.current = false;
    console.info("[storage-upgrade] upgrading", { plan: offer.plan, billingPeriod, items: purchase.ids.length, savedCard: chargedCard !== null });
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
      onPaid?.();
      if (chosen || pageOpened.current) setPaid({ purchase, storage: fresh });
      else onContinue(purchase.ids, "upgraded", fresh);
      return;
    }
    if (result.kind === "stopped") return;
    if (result.kind === "error" && result.code === "amount_changed") {
      setNotice(text("priceChanged"));
      setQuoteRound((round) => round + 1);
      return;
    }
    setNotice(result.kind === "unavailable" ? unavailableMessage(result.reason) : resultMessage(result));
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
      ) : (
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
      </div>
      {app === "badger" && firstPurchase && (
        <ul className="mt-3.5 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[13.5px]">
          {[firstPerk, text("perkProfiles"), text("perkGuarantee")].map((perk) => (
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
      {tight ? (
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

  const renderCard = (url: string | null, savedCardRefused: boolean) => {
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
        {(savedCardRefused || cardRefused) && (
          <p role="alert" data-testid="import-quota-card-refused" className="-mt-3 mb-2 text-[13.5px] text-[hsl(0_80%_76%)]">
            {quote?.card ? text("cardRefused", { last4: quote.card.last4 }) : text("cardRefusedPlain")}
          </p>
        )}
        {checking ? (
          <div data-testid="import-quota-checking" className="flex items-center justify-center gap-3 py-16 text-[15px]">
            <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
            {text("checking")}
          </div>
        ) : paymentView && viewMode === "in-window" ? (
          paymentView === "frame" ? (
            <PaymentFrame url={url} title={text("payTitle", { plan: planName })} onEvent={onViewEvent} className={viewClass}>
              {loading}
            </PaymentFrame>
          ) : (
            <PaymentViewArea bridge={paymentView} url={url} onEvent={onViewEvent} className={viewClass}>
              {loading}
            </PaymentViewArea>
          )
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
          {chosen ? text("backToAccount") : room ? text("done") : importLabel(bought)}
        </MainButton>
      </>
    );
  };

  const heading = (): { title: string; body: string } => {
    if (paid) {
      const bought = items.filter((item) => paid.purchase.ids.includes(item.id));
      const plan = { plan: PLAN_CONFIG[paid.purchase.offer.plan].title, size: planSize(paid.purchase.offer) };
      if (signUp) return { title: text("welcomeTitle"), body: text("welcomeBody", plan) };
      if (chosen) return { title: text("ready", plan), body: text("readyBody") };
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
      return { title: text("payTitle", { plan: planName }), body: viewEvent === "bank-check" ? text("bankCheck") : text(key, vars) };
    }
    if (step === "choose") return { title: text("chooseItems"), body: text("chooseBody", { left: size(quota.spaceLeftBytes) }) };
    return { title, body };
  };
  const { title: headTitle, body: headBody } = heading();
  // The card form is a native view: it cannot scroll with the window, so the mascot gives way sooner there.
  const card = step === "card";

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        hideCloseButton
        overlayClassName="z-110"
        data-testid="import-quota-dialog"
        data-mode={room ? "room" : tight ? "high-usage" : one ? "single" : "batch"}
        data-step={step}
        onInteractOutside={(event) => {
          if (locked) event.preventDefault();
        }}
        className={cn(
          "z-110 mt-10 block max-w-[560px] overflow-visible rounded-3xl border border-[hsl(231_14%_31%)] bg-[linear-gradient(hsl(232_22%_21%),hsl(232_24%_15%))] p-0 text-center shadow-[0_30px_80px_#000a,0_0_0_1px_hsl(var(--primary)/0.15)]",
          card ? "[@media(max-height:1049px)]:mt-0" : "[@media(max-height:759px)]:mt-0",
        )}
      >
        <img
          src={app === "badger" ? badgerWave : parrotSit}
          alt=""
          className={cn(
            "pointer-events-none absolute -top-[98px] left-1/2 h-44 -translate-x-1/2 drop-shadow-[0_10px_20px_#0008]",
            card ? "[@media(max-height:1049px)]:hidden" : "[@media(max-height:759px)]:hidden",
          )}
        />
        <button
          type="button"
          aria-label={text("close")}
          data-testid="import-quota-close"
          disabled={working}
          onClick={close}
          className="absolute right-4 top-3.5 z-10 text-[hsl(228_20%_76%)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
        >
          <X className="h-6 w-6" aria-hidden />
        </button>
        <div
          className={cn(
            "max-h-[calc(100vh-132px)] overflow-y-auto [scrollbar-color:hsl(231_14%_40%)_transparent] [scrollbar-width:thin] px-9 pb-6 pt-[92px]",
            card
              ? "[@media(max-height:1049px)]:max-h-[calc(100vh-32px)] [@media(max-height:1049px)]:pt-9"
              : "[@media(max-height:759px)]:max-h-[calc(100vh-32px)] [@media(max-height:759px)]:pt-9",
          )}
        >
          <DialogTitle className="mb-2 text-[26px] font-bold leading-[1.2] tracking-[-0.01em]">{headTitle}</DialogTitle>
          <DialogDescription className="mb-5 text-[15px] text-[hsl(228_20%_80%)]">{headBody}</DialogDescription>
          {paid
            ? renderPaid(paid)
            : waiting
              ? renderCard(waiting.url, waiting.savedCardRefused)
              : ticked
                ? renderChoose(ticked)
                : renderOffer()}
        </div>
      </DialogContent>
    </Dialog>
  );
};
