import React, { createContext, lazy, Suspense, useContext, useState, ReactNode } from "react";
import { rendererLogger } from "@/logger";

const ingestionContextLog = rendererLogger.child({ scope: "ingestion-context" });

const FileIngestionDialog = lazy(() => import("@/components/FileIngestionDialog"));
const DropQuotaCheck = lazy(() => import("@/components/DropQuotaCheck"));
const AutoPlanOffer = lazy(() => import("@/components/AutoPlanOffer"));

type IngestionContextValue = {
  openIngestion: (paths?: string[]) => void;
};

const IngestionContext = createContext<IngestionContextValue | null>(null);

export const IngestionProvider = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  const [paths, setPaths] = useState<string[]>([]);
  const [pathsNonce, setPathsNonce] = useState(0);
  const [storageAnswered, setStorageAnswered] = useState(false);
  const [check, setCheck] = useState<{ paths: string[]; nonce: number } | null>(null);
  const [started, setStarted] = useState<{ name: string | null } | null>(null);

  const openDialog = (nextPaths: string[], answered: boolean) => {
    setCheck(null);
    setPaths(nextPaths);
    setStorageAnswered(answered);
    setPathsNonce((value) => value + 1);
    setOpen(true);
  };

  // INGS-QUOTA-01: files that would not fit are caught here, before the import window; more files dropped meanwhile
  // join the ones being checked.
  const openIngestion = (initialPaths: string[] = []) => {
    if (open || initialPaths.length === 0 || !window.sf?.scanFiles) {
      openDialog(initialPaths, false);
      return;
    }
    setCheck((current) => ({
      paths: [...new Set([...(current?.paths ?? []), ...initialPaths])],
      nonce: (current?.nonce ?? 0) + 1,
    }));
  };

  return (
    <IngestionContext.Provider value={{ openIngestion }}>
      {children}
      {open ? (
        <Suspense fallback={null}>
          <FileIngestionDialog
            open={open}
            onOpenChange={setOpen}
            paths={paths}
            pathsNonce={pathsNonce}
            storageAnswered={storageAnswered}
            onImportStarted={(name) => setStarted({ name })}
          />
        </Suspense>
      ) : null}
      {check ? (
        <Suspense fallback={null}>
          <DropQuotaCheck key={check.nonce} paths={check.paths} onProceed={openDialog} onCancel={() => setCheck(null)} />
        </Suspense>
      ) : null}
      {started ? (
        <Suspense fallback={null}>
          <AutoPlanOffer uploading={started.name} onClose={() => setStarted(null)} />
        </Suspense>
      ) : null}
    </IngestionContext.Provider>
  );
};

export const useIngestion = () => {
  const ctx = useContext(IngestionContext);
  if (!ctx) {
    if (import.meta.env.DEV) {
      ingestionContextLog.warn({ stack: new Error().stack }, "useIngestion used without provider; falling back to no-op");
    }
    return { openIngestion: () => undefined };
  }
  return ctx;
};
