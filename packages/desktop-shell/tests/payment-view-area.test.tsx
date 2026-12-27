// @vitest-environment jsdom
// ACCT-PAY-01: the card form stays over the place the window keeps for it.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PaymentViewArea } from "../src/components/payment-view-area";

afterEach(cleanup);

it("follows its place when the window around it changes, and closes with it", async () => {
  const bridge = { open: vi.fn(async () => true), move: vi.fn(), close: vi.fn(), onEvent: vi.fn(() => () => {}) };
  let y = 160;
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, y, 300, 400));
  const { unmount } = render(<PaymentViewArea bridge={bridge} url="https://payment.stancer.com/pi_1" onEvent={() => {}} />);
  expect(screen.getByTestId("payment-view-area")).toBeTruthy();
  expect(bridge.open).toHaveBeenCalledWith("https://payment.stancer.com/pi_1", { x: 10, y: 160, width: 300, height: 400 });

  // The centred window grew shorter: the place moved without changing size.
  y = 120;
  await waitFor(() => expect(bridge.move).toHaveBeenLastCalledWith({ x: 10, y: 120, width: 300, height: 400 }));
  const looked = rect.mock.calls.length;
  await waitFor(() => expect(rect.mock.calls.length).toBeGreaterThan(looked + 2));
  expect(bridge.move).toHaveBeenCalledTimes(1);

  unmount();
  expect(bridge.close).toHaveBeenCalledTimes(1);
  rect.mockRestore();
});
