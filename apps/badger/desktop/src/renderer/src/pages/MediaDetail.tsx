import { useCallback } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "@space/ui";
import TopNav from "@/components/TopNav";
import MediaDetailsDialog from "@/components/MediaDetailsDialog";
import { useMediaDetailHistory } from "@/lib/mediaDetailHistory";
import { clearLastAuthenticatedRoute, readLastAuthenticatedRoute } from "@/lib/routePersistence";
import { rendererLogger } from "@/logger";

const mediaDetailLog = rendererLogger.child({ scope: "media-detail" });

/**
 * A film or show opens as its own page (LIB-DETAIL-01), not a modal. Back returns to where it was opened from, or to
 * the library when the page was the first one shown (a restored route).
 *
 * A title no longer in the library (deleted, here or on another device) is a handled state, not an error (UX-CRASH-02):
 * the page says so, goes back the same way, and forgets the stored route so the next launch does not reopen it. It used
 * to draw nothing under the top bar, forever (#6909).
 */
export default function MediaDetail() {
  const { id } = useParams();
  const { t } = useTranslation();
  const { back } = useMediaDetailHistory();
  const onMissing = useCallback(() => {
    const storedRoute = readLastAuthenticatedRoute();
    const wasStored = Boolean(id && storedRoute && (storedRoute === `/media/${id}` || storedRoute.startsWith(`/media/${id}?`)));
    // Info only: a deleted title is legitimate, so it never becomes an error report (UX-CRASH-02). No id or title logged.
    mediaDetailLog.info({ storedRoute: wasStored }, "title no longer in the library; leaving");
    if (wasStored) clearLastAuthenticatedRoute();
    toast.info(t("notify.screen.titleGone"));
    back();
  }, [back, id, t]);
  return (
    <div className="min-h-screen">
      <TopNav />
      <MediaDetailsDialog selectedId={id ?? null} onClose={back} onMissing={onMissing} />
    </div>
  );
}
