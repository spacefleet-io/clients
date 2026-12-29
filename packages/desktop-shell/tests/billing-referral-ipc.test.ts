/**
 * @level integration
 * @req ACCT-REF-03[badger-desktop] @req ACCT-REF-03[parrot]
 * The referral free month from the window's call to HTTP: "pay today" reaches the server only when the window
 * really asked for it, and the server's reason for refusing a card comes back to the window.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setApiBaseUrl } from "@space/shared/api";
import { createBilling, type BillingChannels } from "../src/app-main/billing";

const SUITE = "[billing-referral-ipc]";
const NAMES = [
  "getSubscription", "getAccountStorage", "getAccountAccess", "listAccountNotices", "getBillingStatus", "updateSubscription",
  "setAutoScale", "makeAutoScaleRoom", "claimAutoScaleOffer", "getCheckoutQuote", "startCheckout", "completePayment",
] as const;
const CHANNELS = Object.fromEntries(NAMES.map((name) => [name, name])) as BillingChannels;

const setup = () => {
  const requests: { method: string; path: string; query: Record<string, string>; body: Record<string, unknown> | null }[] = [];
  vi.stubGlobal("fetch", async (input: Request | string | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(request.url);
    const text = await request.text();
    requests.push({ method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: text ? JSON.parse(text) : null });
    console.info(SUITE, request.method, url.pathname + url.search, text || "-");
    const answer = url.pathname.endsWith("/complete") ? { outcome: "refused", reason: "referral_card_used" } : { kind: "first", amountCents: 0, card: null, referralBenefit: "free_month" };
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  });
  setApiBaseUrl("https://api.test");
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  createBilling({ token: () => "tok", returnApp: "badger", log: (line) => console.info(SUITE, line), fail: (line) => console.error(SUITE, line) }).registerIpc(
    { handle: (channel: string, handler: (...args: never[]) => unknown) => void handlers.set(channel, handler as (...args: unknown[]) => unknown) },
    CHANNELS,
  );
  return { requests, call: (name: string, input: unknown) => handlers.get(name)!({}, input) };
};

afterEach(() => vi.unstubAllGlobals());

describe(SUITE, () => {
  it("asks for the quote and the checkout without the free month only when the window said so", async () => {
    const { requests, call } = setup();
    const plan = { plan: "tier1", billingPeriod: "monthly", addonCount: 0 };
    const ticks = { acceptTerms: true, startNow: true };
    await call("getCheckoutQuote", plan);
    await call("getCheckoutQuote", { ...plan, skipFreeMonth: true });
    await call("getCheckoutQuote", { ...plan, skipFreeMonth: "yes" });
    expect(requests.map((r) => r.query.skipFreeMonth)).toEqual([undefined, "true", undefined]);
    requests.length = 0;
    await call("startCheckout", { ...plan, ...ticks });
    await call("startCheckout", { ...plan, ...ticks, skipFreeMonth: true });
    expect(requests.map((r) => r.body?.skipFreeMonth === true)).toEqual([false, true]);
  });

  it("hands the window the reason a card got no free month", async () => {
    const { call } = setup();
    expect(await call("completePayment", "pay_1")).toEqual({ ok: true, value: { outcome: "refused", reason: "referral_card_used" } });
  });
});
