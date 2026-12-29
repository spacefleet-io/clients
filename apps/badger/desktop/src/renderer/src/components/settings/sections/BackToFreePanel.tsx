import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, finishGuaranteeFree, getAccountOverQuotaTitles, getGuarantee, keepPlan, type AccountOverQuotaTitles, type Guarantee } from "@/api";
import { AtRiskTitles, useNamedPlacements } from "@/components/AtRiskTitles";
import { PlanProfileDialog, type PlanProfileDialogProps } from "@space/desktop-shell/components";
import { Button } from "@space/ui";
import { useProfilesSnapshot } from "@space/ui/profiles";
import type { Above1080pTitle } from "@space/shared/above1080p";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { formatLocalizedStorage } from "@space/shared/format";
import { rendererLogger } from "@/logger";
import { SettingHint, SettingPanel } from "../kit";
import { Above1080pList } from "../Above1080pList";

/** `titles` is null when no request is open, or when the library could not be read. */
type LoadedRequest = { guarantee: Guarantee; titles: Above1080pTitle[] | null; deletion: RefundDeletion | null };
/** What the server deletes at the deadline if the library still does not fit the free plan. */
type RefundDeletion = NonNullable<AccountOverQuotaTitles["refund"]>;

const errorOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The open request to go back to the free plan (ACCT-PLAN-13), asked for on the website: what is left to remove, the
 * titles the server deletes at the deadline otherwise (ACCT-PLAN-10), the videos above 1080p, and the refund once both
 * are clear. The quality check stays here: the server is never told. Until the refund starts, the user can also keep the
 * plan (ACCT-PLAN-19).
 */
export function BackToFreePanel({
  token,
  getTitlesAbove1080p,
  revision,
  onFinished,
  profiles,
}: {
  token: string;
  /** Changes with the library, which reads the list and the sizes again. */
  getTitlesAbove1080p: (() => Promise<Above1080pTitle[]>) | undefined;
  /** Changes with each plan change: booking a smaller plan closes the request (ACCT-PLAN-19), so it is read again. */
  revision: number;
  onFinished: () => Promise<void>;
  /** Asks which profile stays when the account has more than the free plan allows (ACCT-PROF-01). */
  profiles: Pick<PlanProfileDialogProps, "language" | "store" | "deleteProfile" | "log">;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n?.language || "en";
  const [guarantee, setGuarantee] = useState<Guarantee | null>(null);
  /** null: not read yet, or could not be read (`unreadable`). */
  const [above, setAbove] = useState<Above1080pTitle[] | null>(null);
  /** null: nothing to delete, or the list could not be read (the amount still shows). */
  const [deletion, setDeletion] = useState<RefundDeletion | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<"finished" | "kept" | null>(null);
  const [askProfile, setAskProfile] = useState(false);

  const readAbove = useCallback(async (): Promise<Above1080pTitle[] | null> => {
    try {
      if (!getTitlesAbove1080p) throw new Error("no library");
      return await getTitlesAbove1080p();
    } catch (error) {
      rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] videos above 1080p could not be read");
      return null;
    }
  }, [getTitlesAbove1080p]);

  const load = useCallback(async (): Promise<LoadedRequest | null> => {
    const next = await getGuarantee(token).catch((error: unknown) => {
      rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] guarantee load failed");
      return null;
    });
    if (!next) return null;
    const [titles, deletion] = await Promise.all([
      next.withdrawal ? readAbove() : null,
      next.withdrawal && next.bytesToRemove > 0
        ? getAccountOverQuotaTitles(token).then(
            (list) => list.refund,
            (error: unknown) => {
              rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] titles to delete could not be read");
              return null;
            }
          )
        : null,
    ]);
    rendererLogger.info(
      { withdrawal: next.withdrawal?.id ?? null, bytesToRemove: next.bytesToRemove, above1080p: titles?.length ?? null, atRisk: deletion?.atRisk.length ?? null },
      "[back-to-free] loaded"
    );
    return { guarantee: next, titles, deletion };
  }, [token, readAbove]);

  const show = (loaded: LoadedRequest | null) => {
    if (!loaded) return;
    setGuarantee(loaded.guarantee);
    setAbove(loaded.titles);
    setDeletion(loaded.deletion);
    setUnreadable(loaded.guarantee.withdrawal !== null && loaded.titles === null);
  };

  useEffect(() => {
    let mounted = true;
    void load().then((loaded) => {
      if (mounted) show(loaded);
    });
    return () => {
      mounted = false;
    };
  }, [load, revision]);

  const finish = async () => {
    setBusy(true);
    setMessage(null);
    try {
      // A video may have been added since the list was drawn: read it again right before the refund.
      const titles = await readAbove();
      setAbove(titles);
      setUnreadable(titles === null);
      if (!titles || titles.length > 0) return setAskProfile(false);
      const result = await finishGuaranteeFree(token);
      rendererLogger.info({}, "[back-to-free] refund finished");
      setGuarantee(result.guarantee);
      setDone("finished");
      await onFinished().catch((error: unknown) =>
        rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] account refresh failed")
      );
    } catch (error) {
      const code = error instanceof ApiError ? error.message : null;
      setAskProfile(code === "too_many_profiles");
      if (code === "too_many_profiles") {
        rendererLogger.info({}, "[back-to-free] finish refused: which profile stays?");
        return;
      }
      rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] finish failed");
      // The panel reads the new state: what is left to remove, or no request any more.
      if (code === "library_too_big" || code === "no_withdrawal") show(await load());
      else setMessage(t(code === "billing_unavailable" ? "account.backToFree.finishRetry" : "account.backToFree.failed"));
    } finally {
      setBusy(false);
    }
  };

  const keep = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await keepPlan(token);
      rendererLogger.info({}, "[back-to-free] plan kept");
      setGuarantee(result.guarantee);
      setDone("kept");
      await onFinished().catch((error: unknown) =>
        rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] account refresh failed")
      );
    } catch (error) {
      const code = error instanceof ApiError ? error.message : null;
      rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] keep failed");
      // The refund started, or the request closed, since the panel was drawn: read where it stands now.
      if (code === "refund_started" || code === "no_withdrawal") show(await load());
      if (code !== "no_withdrawal") setMessage(t(code === "refund_started" ? "account.backToFree.refundStarted" : "account.backToFree.failed"));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <SettingPanel>
        <div data-testid={done === "kept" ? "back-to-free-kept" : "back-to-free-done"} className="text-sm">
          {t(done === "kept" ? "account.backToFree.kept" : "account.backToFree.done")}
        </div>
      </SettingPanel>
    );
  }
  const withdrawal = guarantee?.withdrawal;
  if (!guarantee || !withdrawal) return null;

  const { bytesToRemove, freeLimitBytes } = guarantee;
  const date = formatAccessDate(withdrawal.deadlineAt, lang);
  const limit = formatLocalizedStorage(freeLimitBytes, lang);
  const clear = bytesToRemove === 0 && above?.length === 0;

  return (
    <SettingPanel>
      <div data-testid="back-to-free" className="space-y-3">
        <div className="space-y-1">
          <div className="font-semibold">{t("account.backToFree.title")}</div>
          <SettingHint>{t("account.backToFree.open", { date })}</SettingHint>
          <SettingHint>{t("account.backToFree.uploadsPaused")}</SettingHint>
        </div>
        {bytesToRemove > 0 ? (
          <div data-testid="back-to-free-remove" className="text-sm">
            {t("account.backToFree.remove", { amount: formatLocalizedStorage(bytesToRemove, lang), limit, date })}
          </div>
        ) : null}
        {bytesToRemove > 0 && deletion && deletion.atRisk.length > 0 ? <DeletedAtDeadline deletion={deletion} /> : null}
        <ProfilesAtDeadline store={profiles.store} date={date} />
        {above && above.length > 0 ? (
          <div data-testid="back-to-free-above-1080p" className="space-y-2 text-sm">
            <div>{t("account.backToFree.above1080p")}</div>
            <Above1080pList titles={above} />
          </div>
        ) : null}
        {unreadable ? (
          <div data-testid="back-to-free-unreadable" className="space-y-2 text-sm">
            <div>{t("account.backToFree.unreadable")}</div>
            <Button type="button" size="sm" variant="outline" onClick={() => void load().then(show)}>
              {t("account.backToFree.checkAgain")}
            </Button>
          </div>
        ) : null}
        {withdrawal.lastError ? (
          <div data-testid="back-to-free-last-error" className="text-sm text-destructive">
            {t("account.backToFree.lastError")}
          </div>
        ) : null}
        {clear ? (
          <div className="space-y-2 text-sm">
            <div>{t("account.backToFree.ready")}</div>
            <Button type="button" size="sm" data-testid="back-to-free-finish" disabled={busy} onClick={() => void finish()}>
              {t("account.backToFree.finish")}
            </Button>
          </div>
        ) : null}
        {withdrawal.keepRenewsAt ? (
          <div className="space-y-2 text-sm">
            <div>{t("account.backToFree.keepExplain", { date: formatAccessDate(withdrawal.keepRenewsAt, lang) })}</div>
            <Button type="button" size="sm" variant="outline" data-testid="back-to-free-keep" disabled={busy} onClick={() => void keep()}>
              {t("account.backToFree.keep")}
            </Button>
          </div>
        ) : null}
        {message ? (
          <div data-testid="back-to-free-message" className="text-sm text-destructive">
            {message}
          </div>
        ) : null}
        {askProfile ? (
          <PlanProfileDialog {...profiles} testIdPrefix="back-to-free" onDone={finish} onCancel={() => setAskProfile(false)} />
        ) : null}
      </div>
    </SettingPanel>
  );
}

/** With several profiles: the one the server keeps at the deadline, the oldest, when none was chosen (ACCT-PROF-01). */
function ProfilesAtDeadline({ store, date }: Pick<PlanProfileDialogProps, "store"> & { date: string }) {
  const { t } = useTranslation();
  const { status, profiles } = useProfilesSnapshot(store);
  if (status !== "ready" || profiles.length < 2) return null;
  return (
    <div data-testid="back-to-free-profiles" className="text-sm">
      {t("account.backToFree.profiles", { date, name: profiles[0].name })}
    </div>
  );
}

function DeletedAtDeadline({ deletion }: { deletion: RefundDeletion }) {
  const { t } = useTranslation();
  const titles = useNamedPlacements(deletion.atRisk);
  return (
    <div data-testid="back-to-free-at-risk" className="text-sm">
      {titles ? (
        <AtRiskTitles titles={titles} deletionAt={deletion.deadlineAt} remainingOverBytes={deletion.remainingOverBytes} />
      ) : (
        <SettingHint>{t("account.overQuota.loading")}</SettingHint>
      )}
    </div>
  );
}
