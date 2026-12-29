// PAR-QUOTA-01: whether the songs just read fit the account, asked before their review opens. Shared by the computer and
// the phone; each asks the question its own way.
import { useEffect, useRef, useState } from "react";
import { evaluateImportQuota, type ImportQuotaVerdict } from "@space/shared/importQuota";
import { parrotScanAlbumSizes, type ParrotAlbumSize } from "./importAlbums";
import type { ParrotImportQuotaFigures, ParrotImportReviewCalls } from "./importReview";
import type { ParrotImportScan } from "./scanSongs";

/** Past this the review opens anyway: the check at its confirm still stops an import that does not fit. */
const CHECK_TIMEOUT_MS = 4000;

/** `leftOut`: the files of the albums the user did not pick. `answered`: they were asked and went on. */
export type ParrotImportRoom = { leftOut: ReadonlySet<string>; answered: boolean };
export type ParrotImportQuotaQuestion = ParrotImportQuotaFigures & { items: ParrotAlbumSize[]; verdict: ImportQuotaVerdict };
export type ParrotImportQuotaGate = {
  /** Set once the review can open. */
  room: ParrotImportRoom | null;
  /** The songs do not fit, or nearly fill the account; both null while the account is being read. */
  question: ParrotImportQuotaQuestion | null;
  /** Opens the review with only these albums ({@link ParrotAlbumSize} ids). */
  answer: (ids: readonly string[]) => void;
};

/**
 * One check per mount: a review ends before the next scan can wait for one. The review opens whenever the account
 * cannot be read.
 */
export function useParrotImportQuotaGate(scan: ParrotImportScan, readFigures: ParrotImportReviewCalls["importQuotaFigures"]): ParrotImportQuotaGate {
  const [question, setQuestion] = useState<ParrotImportQuotaQuestion | null>(null);
  const [room, setRoom] = useState<ParrotImportRoom | null>(null);
  const first = useRef({ scan, readFigures });

  useEffect(() => {
    const { scan, readFigures } = first.current;
    let settled = false;
    const proceed = (reason: string) => {
      if (settled) return;
      settled = true;
      console.info(`[import-quota] review opens: ${reason}, ${scan.entries.length} song(s)`);
      setRoom({ leftOut: new Set(), answered: false });
    };
    const timer = setTimeout(() => proceed("timeout"), CHECK_TIMEOUT_MS);

    const check = async () => {
      // Lyrics only: nothing new takes space worth checking.
      if (scan.entries.length === 0) return proceed("no songs");
      const figures = await readFigures();
      if (settled) return;
      if (!figures.ok) return proceed(`check-failed ${figures.code}`);
      const { storage, pendingLocalBytes, billingPeriod, autoScale } = figures.value;
      const items = parrotScanAlbumSizes(scan.entries);
      const { verdict, neededBytes, spaceLeftBytes } = evaluateImportQuota({ items, storage, pendingLocalBytes, billingPeriod });
      console.info(
        `[import-quota] checked after the scan: verdict=${verdict} albums=${items.length} neededBytes=${neededBytes} spaceLeftBytes=${spaceLeftBytes} pendingLocalBytes=${pendingLocalBytes}`,
      );
      if (verdict === "fits") return proceed("fits");
      // The plan moves up at the confirm, once the import is certain; a refused card is worth telling now.
      if (autoScale && !autoScale.declined) return proceed("automatic plan");
      settled = true;
      setQuestion({ ...figures.value, items, verdict });
    };
    check().catch((error: unknown) => proceed(`check-failed ${error instanceof Error ? error.message : String(error)}`));
    return () => {
      settled = true;
      clearTimeout(timer);
    };
  }, []);

  const answer = (ids: readonly string[]) => {
    const items = question?.items ?? [];
    console.info(`[import-quota] answered: ${ids.length} of ${items.length} album(s)`);
    setRoom({ leftOut: new Set(items.filter((item) => !ids.includes(item.id)).flatMap((item) => item.files)), answered: true });
  };

  return { room, question, answer };
}
