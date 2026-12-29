// @vitest-environment jsdom
/**
 * @req ACCT-PLAN-19[badger-desktop] @req UX-NOTICE-08[badger-desktop]
 * @why Chris 2026-12-29: someone who asked to go back to free can change their mind. The top bar says the request is
 *   open on every screen, and the Account page has "Keep my plan" until the refund starts.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Api from "@/api";
import { ApiError } from "@space/shared/api";
import { createDesktopNoticeHistory, type NoticeHistory } from "@space/desktop-shell/services/notifications";
import { BackToFreeSign, useBackToFreeHeadsUp } from "../src/renderer/src/components/BackToFreeSign";
import { BackToFreePanel } from "../src/renderer/src/components/settings/sections/BackToFreePanel";
import en from "../src/renderer/src/i18n/en.json";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const authState = vi.hoisted(() => ({ user: null as { id: string; uploadBlock?: string | null } | null }));
const api = vi.hoisted(() => ({
  getGuarantee: vi.fn(),
  keepPlan: vi.fn(),
  finishGuaranteeFree: vi.fn(),
  getAccountOverQuotaTitles: vi.fn(),
}));
vi.mock("@/auth", () => ({ useAuth: () => ({ user: authState.user, token: "tok" }) }));
vi.mock("@/api", async (importOriginal) => ({ ...(await importOriginal<typeof Api>()), ...api }));
vi.mock("@space/ui/profiles", () => ({ useProfilesSnapshot: () => ({ status: "ready", profiles: [] }) }));

const SUITE = "[back-to-free-keep-plan]";
const USER_ID = "u1";
const nextTask = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
};
const blockedUser = () => ({ id: USER_ID, uploadBlock: "guarantee_withdrawal_pending" });
const guarantee = (withdrawal: Record<string, unknown> | null) => ({
  bytesToRemove: 0,
  freeLimitBytes: 10 * 1024 ** 3,
  withdrawal: withdrawal && {
    id: "w1",
    deadlineAt: "2027-01-19T12:00:00.000Z",
    keepRenewsAt: "2027-02-05T12:00:00.000Z",
    lastError: null,
    ...withdrawal,
  },
});

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{`${location.pathname}${location.search}`}</span>;
}

function HeadsUpHost({ store }: { store: NoticeHistory }) {
  useBackToFreeHeadsUp(store, USER_ID);
  return null;
}

describe("changing one's mind about going back to free", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  const render = async (node: React.ReactElement) => {
    const i18n = createInstance();
    await i18n.init({ lng: "en", resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
    container = document.createElement("div");
    root = createRoot(container);
    const draw = () =>
      act(async () => {
        root?.render(
          <I18nextProvider i18n={i18n}>
            <MemoryRouter initialEntries={["/home"]}>
              <Routes>
                <Route path="*" element={<>{React.cloneElement(node)}<LocationProbe /></>} />
              </Routes>
            </MemoryRouter>
          </I18nextProvider>
        );
        await nextTask();
      });
    await draw();
    return draw;
  };
  const unmount = () => {
    act(() => root?.unmount());
    root = null;
  };
  const byId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = (id: string) =>
    act(async () => {
      byId(id)?.click();
      await nextTask();
    });

  beforeEach(() => {
    window.localStorage.clear();
    vi.resetAllMocks();
    authState.user = blockedUser();
    api.getGuarantee.mockResolvedValue(guarantee({}));
  });
  afterEach(() => {
    if (root) unmount();
  });

  it("shows the date in the top bar and opens the Account page", async () => {
    await render(<BackToFreeSign />);
    console.info(`${SUITE} sign=${container.innerHTML}`);
    expect(byId("back-to-free-sign")?.textContent).toMatch(/^Going back to free on .*19/);
    expect(byId("back-to-free-sign")?.getAttribute("aria-label")).toContain("you cannot add anything");
    await click("back-to-free-sign");
    expect(byId("location")?.textContent).toBe("/settings?section=account");
  });

  it("draws at once on the next screen without asking again, and goes when the request is closed", async () => {
    await render(<BackToFreeSign />);
    unmount();
    const redraw = await render(<BackToFreeSign />);
    expect(byId("back-to-free-sign")).not.toBeNull();
    expect(api.getGuarantee).toHaveBeenCalledTimes(1);
    authState.user = { id: USER_ID, uploadBlock: null };
    await redraw();
    expect(byId("back-to-free-sign")).toBeNull();
  });

  it("keeps the last date when a later read fails, and shows nothing without a request", async () => {
    const redraw = await render(<BackToFreeSign />);
    api.getGuarantee.mockRejectedValue(new Error("offline"));
    authState.user = blockedUser();
    await redraw();
    expect(api.getGuarantee).toHaveBeenCalledTimes(2);
    expect(byId("back-to-free-sign")).not.toBeNull();
    unmount();
    api.getGuarantee.mockClear();
    authState.user = { id: USER_ID, uploadBlock: null };
    await render(<BackToFreeSign />);
    expect(byId("back-to-free-sign")).toBeNull();
    expect(api.getGuarantee).not.toHaveBeenCalled();
  });

  it("adds one entry to the notice history per request", async () => {
    const store = createDesktopNoticeHistory(`sf.notifications.${USER_ID}`);
    await render(<HeadsUpHost store={store} />);
    expect(store.getAll().map((entry) => [entry.key, entry.kind, entry.target])).toEqual([
      ["account-back-to-free:w1", "lasting", "/settings?section=account"],
    ]);
    store.clearAll();
    unmount();
    await render(<HeadsUpHost store={store} />);
    expect(store.getAll()).toHaveLength(0);
    unmount();
    authState.user = blockedUser();
    api.getGuarantee.mockResolvedValue(guarantee({ id: "w2" }));
    await render(<HeadsUpHost store={store} />);
    expect(store.getAll()).toHaveLength(1);
  });

  const onFinished = vi.fn(async () => undefined);
  const noTitles = async () => [];
  const panel = (
    <BackToFreePanel
      token="tok"
      getTitlesAbove1080p={noTitles}
      revision={0}
      onFinished={onFinished}
      profiles={{} as React.ComponentProps<typeof BackToFreePanel>["profiles"]}
    />
  );

  it("keeps the plan from the Account page, saying when the next payment is", async () => {
    onFinished.mockResolvedValue(undefined);
    api.keepPlan.mockResolvedValue({ guarantee: guarantee(null) });
    await render(panel);
    expect(byId("back-to-free")?.textContent).toMatch(/your next payment is on .*2027/);
    await click("back-to-free-keep");
    expect(api.keepPlan).toHaveBeenCalledWith("tok");
    expect(byId("back-to-free-kept")?.textContent).toBe(en.account.backToFree.kept);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("has no button once the refund started, and says so when it started meanwhile", async () => {
    await render(panel);
    api.keepPlan.mockRejectedValue(new ApiError(409, { error: "refund_started" }));
    api.getGuarantee.mockResolvedValue(guarantee({ keepRenewsAt: null }));
    await click("back-to-free-keep");
    expect(byId("back-to-free-message")?.textContent).toBe(en.account.backToFree.refundStarted);
    expect(byId("back-to-free-keep")).toBeNull();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it("leaves the button for another try after a failure", async () => {
    await render(panel);
    api.keepPlan.mockRejectedValue(new Error("offline"));
    await click("back-to-free-keep");
    expect(byId("back-to-free-message")?.textContent).toBe(en.account.backToFree.failed);
    expect(byId("back-to-free-keep")?.hasAttribute("disabled")).toBe(false);
  });
});
