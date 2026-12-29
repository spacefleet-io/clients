import type { ReactNode } from "react";
import { useParrotImportQuotaGate, type ParrotImportRoom } from "@space/parrot-ingest/review";
import type { ParrotImportScan, ParrotLanguage } from "../../shared/ipc";
import StorageUpgradeDialog from "./StorageUpgradeDialog";

const readFigures = () => window.parrot.importQuotaFigures();

/**
 * PAR-QUOTA-01: the upgrade window as soon as the dropped songs are read, before the import's review. Renders nothing
 * while it reads the account, and lets the review (`children`) open whenever it cannot tell.
 */
export default function ImportQuotaCheck({
  language,
  scan,
  onCancel,
  children,
}: {
  language: ParrotLanguage;
  scan: ParrotImportScan;
  onCancel: () => void;
  children: (room: ParrotImportRoom) => ReactNode;
}) {
  const { room, question, answer } = useParrotImportQuotaGate(scan, readFigures);

  if (room) return children(room);
  if (!question) return null;
  return (
    <StorageUpgradeDialog
      language={language}
      kind={scan.entries.length === 1 ? "song" : "album"}
      items={question.items}
      storage={question.storage}
      pendingLocalBytes={question.pendingLocalBytes}
      billingPeriod={question.billingPeriod}
      onContinue={(ids, choice) => answer(choice === "selection" ? ids : question.items.map((item) => item.id))}
      onCancel={onCancel}
    />
  );
}
