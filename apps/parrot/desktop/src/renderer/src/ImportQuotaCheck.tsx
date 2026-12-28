import { useEffect, useRef, useState, type ReactNode } from "react";
import { evaluateImportQuota } from "@space/shared/importQuota";
import type { StorageUpgradeItem } from "@space/desktop-shell/components";
import type { ParrotImportQuotaFigures, ParrotImportScan, ParrotLanguage } from "../../shared/ipc";
import { parrotLightCopyBytes } from "../../shared/importQuota";
import type { Translate } from "./i18n";
import { parrotFileAlbums } from "./ImportReview";
import StorageUpgradeDialog from "./StorageUpgradeDialog";

/** Past this the review opens anyway: the check at its confirm still stops an import that does not fit. */
const CHECK_TIMEOUT_MS = 4000;

type AlbumItem = StorageUpgradeItem & { files: string[] };

/** The scan's albums with what each adds to the account: its files and their light copies (PAR-FMT-02). */
const albumItems = (scan: ParrotImportScan): AlbumItem[] => {
  const bytes = new Map(scan.entries.map((entry) => [entry.file, entry.size + parrotLightCopyBytes(entry.durationMs)]));
  return parrotFileAlbums(scan.entries).map((album) => ({
    id: album.key,
    label: [album.title, album.artist].filter(Boolean).join(" – "),
    bytes: album.files.reduce((sum, file) => sum + (bytes.get(file) ?? 0), 0),
    files: album.files,
  }));
};

/** `leftOut`: the files of the albums the user did not pick. `answered`: they saw the upgrade window and went on. */
type Room = { leftOut: ReadonlySet<string>; answered: boolean };

/**
 * PAR-QUOTA-01: the upgrade window as soon as the dropped songs are read, before the import's review. Renders nothing
 * while it reads the account, and lets the review (`children`) open whenever it cannot tell. One check per
 * mount: a review ends before the next scan can wait for one.
 */
export default function ImportQuotaCheck({
  t,
  language,
  scan,
  onCancel,
  children,
}: {
  t: Translate;
  language: ParrotLanguage;
  scan: ParrotImportScan;
  onCancel: () => void;
  children: (room: Room) => ReactNode;
}) {
  const [gate, setGate] = useState<(ParrotImportQuotaFigures & { items: AlbumItem[] }) | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const firstScan = useRef(scan);

  useEffect(() => {
    const scan = firstScan.current;
    let settled = false;
    const proceed = (reason: string) => {
      if (settled) return;
      settled = true;
      console.info(`[import-quota] review opens: ${reason}, ${scan.entries.length} song(s)`);
      setRoom({ leftOut: new Set(), answered: false });
    };
    const timer = window.setTimeout(() => proceed("timeout"), CHECK_TIMEOUT_MS);

    const check = async () => {
      // Lyrics only: nothing new takes space worth checking.
      if (scan.entries.length === 0) return proceed("no songs");
      const figures = await window.parrot.importQuotaFigures();
      if (settled) return;
      if (!figures.ok) return proceed(`check-failed ${figures.code}`);
      const { storage, pendingLocalBytes, billingPeriod, autoScale } = figures.value;
      const items = albumItems(scan);
      const verdict = evaluateImportQuota({ items, storage, pendingLocalBytes, billingPeriod });
      console.info(
        `[import-quota] checked after the scan: verdict=${verdict.verdict} albums=${items.length} neededBytes=${verdict.neededBytes} spaceLeftBytes=${verdict.spaceLeftBytes} pendingLocalBytes=${pendingLocalBytes} plan=${storage.plan} limitBytes=${storage.limitBytes ?? "unlimited"}`,
      );
      if (verdict.verdict === "fits") return proceed("fits");
      // The plan moves up at the confirm, once the import is certain; a refused card is worth telling now.
      if (autoScale && !autoScale.declined) return proceed("automatic plan");
      settled = true;
      setGate({ ...figures.value, items });
    };
    check().catch((error: unknown) => proceed(`check-failed ${error instanceof Error ? error.message : String(error)}`));
    return () => {
      settled = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (room) return children(room);
  if (!gate) return null;
  return (
    <StorageUpgradeDialog
      t={t}
      language={language}
      kind={scan.entries.length === 1 ? "song" : "album"}
      items={gate.items}
      storage={gate.storage}
      pendingLocalBytes={gate.pendingLocalBytes}
      billingPeriod={gate.billingPeriod}
      onContinue={(ids, choice) => {
        console.info(`[import-quota] answered ${choice}: ${ids.length} of ${gate.items.length} album(s)`);
        const leftOut = choice === "selection" ? gate.items.filter((item) => !ids.includes(item.id)).flatMap((item) => item.files) : [];
        setRoom({ leftOut: new Set(leftOut), answered: true });
      }}
      onCancel={onCancel}
    />
  );
}
