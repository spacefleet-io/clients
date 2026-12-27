// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentFrame } from "../src/components/payment-frame";
import { announceFramedPaymentReturn } from "../src/paymentFrameReturn";

const RETURN = { type: "spacefleet:payment-return", paymentId: "p1" };

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("PaymentFrame", () => {
  const setup = () => {
    const onEvent = vi.fn();
    render(<PaymentFrame url="https://payment.stancer.com/pi_1" title="Pay" onEvent={onEvent} />);
    const frame = screen.getByTestId("payment-frame") as HTMLIFrameElement;
    const send = (init: MessageEventInit) => window.dispatchEvent(new MessageEvent("message", init));
    return { onEvent, frame, send };
  };

  it("reports the loaded form and the return page of its own frame", () => {
    const { onEvent, frame, send } = setup();
    fireEvent.load(frame);
    expect(onEvent).toHaveBeenLastCalledWith("loaded");
    send({ source: frame.contentWindow, origin: window.location.origin, data: RETURN });
    expect(onEvent).toHaveBeenLastCalledWith("returned");
  });

  it("ignores a return said by another window, another site or another message", () => {
    const { onEvent, frame, send } = setup();
    send({ source: window, origin: window.location.origin, data: RETURN });
    send({ source: frame.contentWindow, origin: "https://evil.example", data: RETURN });
    send({ source: frame.contentWindow, origin: window.location.origin, data: { type: "other" } });
    send({ source: frame.contentWindow, origin: window.location.origin, data: null });
    expect(onEvent).not.toHaveBeenCalled();
  });
});

describe("announceFramedPaymentReturn", () => {
  const framedAt = (search: string) => {
    const postMessage = vi.fn();
    vi.stubGlobal("parent", { postMessage });
    window.history.replaceState(null, "", `/en/start${search}`);
    return postMessage;
  };

  it("tells only its own site, and says the page must not render", () => {
    const postMessage = framedAt("?billing=return&payment=p1");
    expect(announceFramedPaymentReturn()).toBe(true);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(RETURN, window.location.origin);
  });

  it("lets the site render when framed on another address, or when returned to in the full page", () => {
    const postMessage = framedAt("?billing=return");
    expect(announceFramedPaymentReturn()).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/en/start?billing=return&payment=p1");
    expect(announceFramedPaymentReturn()).toBe(false);
  });
});
