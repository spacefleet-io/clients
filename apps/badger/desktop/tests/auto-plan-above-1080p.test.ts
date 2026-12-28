// @vitest-environment jsdom
/**
 * @level unit
 * @req ACCT-SCALE-01[badger-desktop]
 *
 * Switching the automatic plan on in Settings also answers whether the library holds videos above 1080p. That answer
 * never undoes the switch.
 */
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ setAutoScale: vi.fn(), makeAutoScaleRoom: vi.fn(), reportAbove1080p: vi.fn() }));
vi.mock("@/api", () => api);
vi.mock("@/auth", () => ({ useAuth: () => ({ token: "token" }) }));

import { autoScaleApi } from "../src/renderer/src/lib/planChange";

const ON = { enabled: true, billingPeriod: "monthly", acceptTerms: true, startNow: true } as const;
const DONE = { autoScale: null };

beforeEach(() => {
  vi.resetAllMocks();
  api.setAutoScale.mockResolvedValue(DONE);
  api.reportAbove1080p.mockResolvedValue({ kept: true });
});

it("answers yes with a 4K title and no without one, after the switch", async () => {
  await autoScaleApi("token", async () => [{ id: "dune" }]).setAutoScale(ON);
  await autoScaleApi("token", async () => []).setAutoScale(ON);
  expect(api.reportAbove1080p.mock.calls).toEqual([["token", true], ["token", false]]);
  expect(api.setAutoScale.mock.invocationCallOrder[0]).toBeLessThan(api.reportAbove1080p.mock.invocationCallOrder[0] ?? 0);
});

it("sends nothing when the plan is switched off or the switch is refused", async () => {
  const titles = vi.fn(async () => []);
  await autoScaleApi("token", titles).setAutoScale({ enabled: false });
  api.setAutoScale.mockRejectedValue(new Error("refused"));
  await expect(autoScaleApi("token", titles).setAutoScale(ON)).rejects.toThrow("refused");
  expect(titles).not.toHaveBeenCalled();
  expect(api.reportAbove1080p).not.toHaveBeenCalled();
});

it("stays on when the library cannot be read", async () => {
  const unreadable = async (): Promise<unknown[]> => {
    throw new Error("library still loading");
  };
  await expect(autoScaleApi("token", unreadable).setAutoScale(ON)).resolves.toEqual(DONE);
  expect(api.reportAbove1080p).not.toHaveBeenCalled();
});
