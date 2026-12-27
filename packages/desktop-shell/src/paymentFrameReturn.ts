/**
 * The website's card form is framed inside the payment window (ACCT-PAY-15). Once the payment ends, Stancer sends the
 * frame back to our own site: that framed page only tells the window around it, and shows nothing.
 */

const MESSAGE_TYPE = "spacefleet:payment-return";

/** True when this page is the framed return page: the window around it was told, so the site must not render here. */
export const announceFramedPaymentReturn = (): boolean => {
  if (window.parent === window) return false;
  const params = new URLSearchParams(window.location.search);
  const paymentId = params.get("payment");
  if (params.get("billing") !== "return" || !paymentId) return false;
  console.info("[payment-frame] framed return, telling the window around it", { paymentId });
  window.parent.postMessage({ type: MESSAGE_TYPE, paymentId }, window.location.origin);
  return true;
};

/** Whether `event` is that message, sent by the page inside `frame`. */
export const isFramedPaymentReturn = (event: MessageEvent, frame: HTMLIFrameElement | null): boolean =>
  frame !== null &&
  event.source === frame.contentWindow &&
  event.origin === window.location.origin &&
  typeof event.data === "object" &&
  event.data !== null &&
  "type" in event.data &&
  event.data.type === MESSAGE_TYPE;
