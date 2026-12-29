/**
 * An open request to go back to the free plan on the computer (UX-NOTICE-08, ACCT-PLAN-19), said like an unpaid account:
 * a small chip in the top bar on every route, plus one heads-up in the bell's history per request. The chip names the
 * date of the refund and opens Settings → Account, where `BackToFreePanel` explains the request and can cancel it.
 *
 * `user.uploadBlock` (`/auth/me`) says a request is open; its date comes from `GET /billing/guarantee`, read once per
 * `/auth/me` answer and shared by the chip and the heads-up. No polling.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DesktopStatusChip } from "@space/desktop-shell/components";
import type { NoticeHistory } from "@space/desktop-shell/services/notifications";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { getGuarantee, type Guarantee, type User } from "@/api";
import { useAuth } from "@/auth";
import { UNPAID_ACCOUNT_SETTINGS } from "@/components/UnpaidAccessSign";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "back-to-free" });

type OpenRequest = Guarantee["withdrawal"];

/** By user object, which every `/auth/me` answer replaces. `value` lets the next route's top bar draw the chip at once. */
const requests = new WeakMap<User, { answer: Promise<OpenRequest>; value: OpenRequest }>();

const readRequest = (user: User, token: string): Promise<OpenRequest> => {
  const known = requests.get(user);
  if (known) return known.answer;
  const answer = getGuarantee(token).then(({ withdrawal }) => {
    log.info({ withdrawal: withdrawal?.id ?? null, deadlineAt: withdrawal?.deadlineAt ?? null }, "back-to-free sign loaded");
    entry.value = withdrawal;
    return withdrawal;
  });
  const entry = { answer, value: null as OpenRequest };
  requests.set(user, entry);
  answer.catch((error: unknown) => {
    log.warn({ err: error instanceof Error ? error.message : String(error) }, "back-to-free sign could not be loaded");
    requests.delete(user);
  });
  return answer;
};

/** The open request, or null. While a newer answer is read, or when it fails, the last one stays. */
function useBackToFreeRequest(): OpenRequest {
  const { user, token } = useAuth();
  const blocked = user?.uploadBlock === "guarantee_withdrawal_pending" ? user : null;
  const [request, setRequest] = useState<OpenRequest>(() => (blocked ? (requests.get(blocked)?.value ?? null) : null));
  useEffect(() => {
    if (!blocked || !token) {
      setRequest(null);
      return;
    }
    let replaced = false;
    readRequest(blocked, token).then(
      (next) => {
        if (!replaced) setRequest(next);
      },
      () => undefined
    );
    return () => {
      replaced = true;
    };
  }, [blocked, token]);
  return blocked ? request : null;
}

export function BackToFreeSign() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const request = useBackToFreeRequest();
  if (!request) return null;
  const date = formatAccessDate(request.deadlineAt, i18n.language);
  return (
    <DesktopStatusChip
      testId="back-to-free-sign"
      data={{ "data-deadline-at": request.deadlineAt }}
      sign={t("account.backToFree.sign", { date })}
      message={`${t("account.backToFree.open", { date })} ${t("account.backToFree.uploadsPaused")}`}
      onClick={() => navigate(UNPAID_ACCOUNT_SETTINGS)}
    />
  );
}

/** localStorage key holding the id of the request whose heads-up entry was already added. */
export const backToFreeHeadsUpKey = (userId: string) => `sf.notifications.${userId}.back-to-free-heads-up`;

/** Adds the heads-up to the bell's history once per request (UX-NOTICE-08). */
export function useBackToFreeHeadsUp(history: NoticeHistory | null, userId: string | null) {
  const { t, i18n } = useTranslation();
  const request = useBackToFreeRequest();
  useEffect(() => {
    if (!history || !userId || !request) return;
    const key = backToFreeHeadsUpKey(userId);
    if (window.localStorage.getItem(key) === request.id) return;
    const date = formatAccessDate(request.deadlineAt, i18n.language);
    history.record({
      key: `account-back-to-free:${request.id}`,
      kind: "lasting",
      level: "warning",
      scope: "account",
      title: { key: "account.backToFree.title" },
      message: `${t("account.backToFree.open", { date })} ${t("account.backToFree.uploadsPaused")}`,
      target: UNPAID_ACCOUNT_SETTINGS,
    });
    window.localStorage.setItem(key, request.id);
  }, [history, userId, request, t, i18n.language]);
}

export default BackToFreeSign;
