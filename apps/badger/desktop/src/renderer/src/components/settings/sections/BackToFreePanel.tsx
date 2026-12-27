import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, finishGuaranteeFree, getGuarantee, type Guarantee } from "@/api";
import { Button } from "@space/ui";
import type { Above1080pTitle } from "@space/shared/above1080p";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { formatLocalizedStorage } from "@space/shared/format";
import { rendererLogger } from "@/logger";
import { SettingHint, SettingPanel } from "../kit";
import { Above1080pList } from "../Above1080pList";

/** `titles` is null when no request is open, or when the library could not be read. */
type LoadedRequest = { guarantee: Guarantee; titles: Above1080pTitle[] | null };

const errorOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The open request to go back to the free plan (ACCT-PLAN-13), asked for on the website: what is left to remove, the
 * videos above 1080p, and the refund once both are clear. The quality check stays here: the server is never told.
 */
export function BackToFreePanel({
  token,
  getTitlesAbove1080p,
  onFinished,
}: {
  token: string;
  /** Changes with the library, which reads the list and the sizes again. */
  getTitlesAbove1080p: (() => Promise<Above1080pTitle[]>) | undefined;
  onFinished: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n?.language || "en";
  const [guarantee, setGuarantee] = useState<Guarantee | null>(null);
  /** null: not read yet, or could not be read (`unreadable`). */
  const [above, setAbove] = useState<Above1080pTitle[] | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);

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
    const titles = next.withdrawal ? await readAbove() : null;
    rendererLogger.info(
      { withdrawal: next.withdrawal?.id ?? null, bytesToRemove: next.bytesToRemove, above1080p: titles?.length ?? null },
      "[back-to-free] loaded"
    );
    return { guarantee: next, titles };
  }, [token, readAbove]);

  const show = (loaded: LoadedRequest | null) => {
    if (!loaded) return;
    setGuarantee(loaded.guarantee);
    setAbove(loaded.titles);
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
  }, [load]);

  const finish = async () => {
    setBusy(true);
    setMessage(null);
    try {
      // A video may have been added since the list was drawn: read it again right before the refund.
      const titles = await readAbove();
      setAbove(titles);
      setUnreadable(titles === null);
      if (!titles || titles.length > 0) return;
      const result = await finishGuaranteeFree(token);
      rendererLogger.info({}, "[back-to-free] refund finished");
      setGuarantee(result.guarantee);
      setDone(true);
      await onFinished().catch((error: unknown) =>
        rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] account refresh failed")
      );
    } catch (error) {
      const code = error instanceof ApiError ? error.message : null;
      rendererLogger.warn({ error: errorOf(error) }, "[back-to-free] finish failed");
      // The panel reads the new state: what is left to remove, or no request any more.
      if (code === "library_too_big" || code === "no_withdrawal") show(await load());
      else setMessage(t(code === "billing_unavailable" ? "account.backToFree.finishRetry" : "account.backToFree.failed"));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <SettingPanel>
        <div data-testid="back-to-free-done" className="text-sm">
          {t("account.backToFree.done")}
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
        {message ? (
          <div data-testid="back-to-free-message" className="text-sm text-destructive">
            {message}
          </div>
        ) : null}
      </div>
    </SettingPanel>
  );
}
