/**
 * @test-id DESKTOP-SHELL-SESSION-CHECK-001
 * @level unit (the launch check with a server that answers when the test says so)
 * @req OFFL-NET-01[parrot,dodo] DODO-OFFL-02[dodo]
 * @why On a network that accepts and never answers, the window opens after a short wait instead of staying on its
 *   loading screen; a refusal that comes later still shows the sign-in screen, and an answer in time costs no reload.
 * @covers packages/desktop-shell/src/account-main/sessionCheck.ts
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSessionCheck } from "../../src/account-main";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const launch = () => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const check = vi.fn(() => promise);
  const showAgain = vi.fn();
  const session = createSessionCheck({ check, showAgain });
  const opened = vi.fn();
  void session.ready().then(opened);
  return { answer: resolve, check, showAgain, session, opened };
};

test("a server that never answers holds the window for two seconds only", async () => {
  const { opened, session, check } = launch();
  await vi.advanceTimersByTimeAsync(1900);
  expect(opened).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(opened).toHaveBeenCalled();
  // The window asks for its state again and again: it is not held a second time, nor checked twice.
  const again = vi.fn();
  void session.ready().then(again);
  await vi.advanceTimersByTimeAsync(0);
  expect(again).toHaveBeenCalled();
  expect(check).toHaveBeenCalledTimes(1);
});

test("a late answer that changes the account's state shows the window again, any other does not", async () => {
  const refused = launch();
  await vi.advanceTimersByTimeAsync(2100);
  refused.answer(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(refused.showAgain).toHaveBeenCalledTimes(1);

  const fine = launch();
  await vi.advanceTimersByTimeAsync(2100);
  fine.answer(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(fine.showAgain).not.toHaveBeenCalled();
});

test("an answer in time opens the window at once, already in its new state", async () => {
  const { answer, opened, showAgain } = launch();
  answer(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(opened).toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5000);
  expect(showAgain).not.toHaveBeenCalled();
});
