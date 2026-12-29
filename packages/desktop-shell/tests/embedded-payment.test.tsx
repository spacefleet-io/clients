// @vitest-environment jsdom
// ACCT-PAY-15: Stripe's card form mounted inside the website's payment window.
import { StrictMode } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadStripe } from "@stripe/stripe-js/pure";
import { EmbeddedPayment } from "../src/components/embedded-payment";

vi.mock("@stripe/stripe-js/pure", () => ({ loadStripe: vi.fn() }));

const PAGE = { clientSecret: "cs_test_1_secret", publishableKey: "pk_test_1" };

/** Stripe's script, which throws when a second form is made while one exists. */
const fakeStripe = () => {
  let alive = 0;
  const completions: Array<() => void> = [];
  const secrets: string[] = [];
  const createEmbeddedCheckoutPage = vi.fn(async (options: { fetchClientSecret: () => Promise<string>; onComplete: () => void }) => {
    if (alive > 0) throw new Error("You cannot have multiple Embedded Checkout objects.");
    alive += 1;
    secrets.push(await options.fetchClientSecret());
    completions.push(options.onComplete);
    return {
      mount: (element: HTMLElement) => element.append("card form"),
      destroy: () => {
        alive -= 1;
      },
    };
  });
  vi.mocked(loadStripe).mockResolvedValue({ createEmbeddedCheckoutPage } as unknown as Awaited<ReturnType<typeof loadStripe>>);
  return { alive: () => alive, completions, secrets };
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EmbeddedPayment", () => {
  it("mounts the form of the checkout, reports it and the finished payment, and removes it on the way out", async () => {
    const stripe = fakeStripe();
    const onEvent = vi.fn();
    const { unmount } = render(<EmbeddedPayment page={PAGE} onEvent={onEvent} />);
    await waitFor(() => expect(onEvent).toHaveBeenCalledWith("loaded"));
    expect(loadStripe).toHaveBeenCalledWith("pk_test_1");
    expect(stripe.secrets).toEqual(["cs_test_1_secret"]);
    expect(screen.getByTestId("embedded-payment").textContent).toBe("card form");
    stripe.completions[0]!();
    expect(onEvent).toHaveBeenLastCalledWith("returned");
    unmount();
    await waitFor(() => expect(stripe.alive()).toBe(0));
  });

  it("says so when Stripe's script is blocked", async () => {
    vi.mocked(loadStripe).mockRejectedValue(new Error("Failed to load Stripe.js"));
    const onEvent = vi.fn();
    render(<EmbeddedPayment page={PAGE} onEvent={onEvent} />);
    await waitFor(() => expect(onEvent).toHaveBeenCalledExactlyOnceWith("failed"));
  });

  it("waits until the form before it is gone, when React mounts twice and when another checkout follows", async () => {
    const stripe = fakeStripe();
    const onEvent = vi.fn();
    const { rerender } = render(<EmbeddedPayment page={PAGE} onEvent={onEvent} />, { wrapper: StrictMode });
    await waitFor(() => expect(onEvent).toHaveBeenCalledWith("loaded"));
    rerender(<EmbeddedPayment page={{ ...PAGE, clientSecret: "cs_test_2_secret" }} onEvent={onEvent} />);
    await waitFor(() => expect(stripe.secrets.at(-1)).toBe("cs_test_2_secret"));
    await waitFor(() => expect(onEvent).toHaveBeenCalledTimes(2));
    expect(onEvent).not.toHaveBeenCalledWith("failed");
    expect(stripe.alive()).toBe(1);
  });
});
