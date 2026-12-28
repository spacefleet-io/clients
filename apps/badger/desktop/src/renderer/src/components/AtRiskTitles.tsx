/**
 * The titles the server will delete, named from the library (`nameOverQuotaPlacements`), newest first. Each has a
 * download button: the app's own "Save offline" (`OfflineDownloadConfirmDialog`), which keeps a copy on this computer.
 * Used for an account over its storage (ACCT-OVER-01) and for an open request to go back to free (ACCT-PLAN-10).
 */
import { Suspense, lazy, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@space/ui";
import { Download } from "lucide-react";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { formatLocalizedStorage } from "@space/shared/format";
import { nameOverQuotaPlacements, type OverQuotaPlacement, type OverQuotaTitle } from "@space/shared/overQuotaTitles";
import { useLibraryActions, useLibraryData } from "@/lib/libraryContext";
import { useClientConfig } from "@/lib/useClientConfig";
import type { OfflineScope } from "@/lib/offlineEstimator";
import type { MediaDetails } from "@/lib/libraryDb";

const OfflineDownloadConfirmDialog = lazy(() => import("@/components/OfflineDownloadConfirmDialog"));

/** The placements with their titles; null while the library is read. */
export const useNamedPlacements = <P extends OverQuotaPlacement>(placements: P[]): Array<OverQuotaTitle<P>> | null => {
  const { media } = useLibraryData();
  const { fetchMediaDetails } = useLibraryActions();
  const [named, setNamed] = useState<Array<OverQuotaTitle<P>> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void nameOverQuotaPlacements(
      placements,
      media.map((row) => row.id),
      fetchMediaDetails
    ).then((next) => {
      if (!cancelled) setNamed(next);
    });
    return () => {
      cancelled = true;
    };
  }, [placements, media, fetchMediaDetails]);
  return named;
};

export const placementLabel = (t: TFunction, item: OverQuotaTitle) => {
  if (!item.details) return t("account.overQuota.unknownTitle");
  if (!item.episode) return item.details.title;
  return t("account.overQuota.episodeLabel", {
    title: item.details.title,
    season: item.episode.seasonNumber,
    episode: item.episode.episodeNumber,
  });
};

const scopeOf = (item: OverQuotaTitle): OfflineScope =>
  item.episode
    ? { kind: "episode", episodeId: item.episode.id, seasonNumber: item.episode.seasonNumber, episodeNumber: item.episode.episodeNumber }
    : { kind: "movie" };

export function AtRiskTitles({
  titles,
  deletionAt,
  remainingOverBytes,
}: {
  titles: OverQuotaTitle[];
  /** When the server deletes them; null once no timeline runs. */
  deletionAt: string | null;
  remainingOverBytes: number;
}) {
  const { t, i18n } = useTranslation();
  const clientConfig = useClientConfig();
  const [download, setDownload] = useState<{ details: MediaDetails; scope: OfflineScope } | null>(null);
  const deletionDate = formatAccessDate(deletionAt, i18n.language);
  return (
    <section className="space-y-2" data-testid="over-quota-at-risk">
      <h3 className="font-medium">
        {deletionDate ? t("account.overQuota.atRiskTitle", { date: deletionDate }) : t("account.overQuota.atRiskTitleNoDate")}
      </h3>
      <p className="text-xs text-muted-foreground">{t("account.overQuota.atRiskHint")}</p>
      <ul className="space-y-1">
        {titles.map((item) => (
          <li key={item.placementId} className="flex items-center gap-2" data-testid={`over-quota-at-risk-${item.placementId}`}>
            <span className="min-w-0 flex-1 truncate">{placementLabel(t, item)}</span>
            <span className="text-xs text-muted-foreground">{formatLocalizedStorage(item.bytes, i18n.language)}</span>
            {item.details && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDownload({ details: item.details!, scope: scopeOf(item) })}
                data-testid={`over-quota-download-${item.placementId}`}
              >
                <Download className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {t("account.overQuota.download")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {remainingOverBytes > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="over-quota-remaining">
          {t("account.overQuota.remainingOver", { excess: formatLocalizedStorage(remainingOverBytes, i18n.language) })}
        </p>
      )}
      {download && (
        <Suspense fallback={null}>
          <OfflineDownloadConfirmDialog
            open
            onOpenChange={(next) => !next && setDownload(null)}
            scope={download.scope}
            details={download.details}
            clientConfig={clientConfig}
          />
        </Suspense>
      )}
    </section>
  );
}
