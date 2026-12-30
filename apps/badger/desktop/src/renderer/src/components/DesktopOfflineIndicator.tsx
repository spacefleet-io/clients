/**
 * Offline on the computer (UX-NOTICE-02, OFFL-PLAY-02): a normal state, said in two small ways and never with a bar.
 *
 * - `DesktopOfflineIndicator`: a compact chip in the top bar, beside the Badger name. It shows while the OS reports no
 *   network, while the library runs on downloaded titles because the server is unreachable, and while sync is paused
 *   on local data. One word on screen; the full meaning is in its accessible label. In the two library cases it is a
 *   button that retries.
 * - `DesktopOfflineNotice`: mounted once at the app level (the top bar remounts on every page change). It says the
 *   state once in a toast from the shared Toaster, which floats over the page and leaves after the standard toast
 *   time, and takes it back when the connection returns.
 *
 * Desktop sibling of packages/mobile-shell/src/components/mobile-offline-indicator.tsx (React Native).
 */
import { useEffect, useState } from "react";
import { CloudOff, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useOnline } from "@space/desktop-shell/hooks";
import { useDesktopOfflineNotice } from "@space/desktop-shell/desktop-offline-notice";
import { DesktopStatusChip } from "@space/desktop-shell/desktop-status-chip";
import {
  isOfflineModeFallbackMessage,
  isSyncUnavailableFallbackMessage,
  useLibraryActions,
  useLibraryShell,
} from "@/lib/libraryContext";
import { rendererLogger } from "@/logger";

const offlineLog = rendererLogger.child({ scope: "desktop-offline-notice" });

export type DesktopOfflineSource = "network" | "library" | "sync";

export const OFFLINE_TOAST_ID = "badger-offline";

// The library cases come first: they hold even when the OS thinks it is online (wifi up, server down). @offline-mode
const useOfflineSource = (): { source: DesktopOfflineSource | null; error: string | null } => {
  const online = useOnline();
  const { error } = useLibraryShell();
  if (isOfflineModeFallbackMessage(error)) return { source: "library", error };
  if (isSyncUnavailableFallbackMessage(error)) return { source: "sync", error };
  return { source: online ? null : "network", error };
};

export function DesktopOfflineIndicator() {
  const { source, error } = useOfflineSource();
  const { reload } = useLibraryActions();
  const { t } = useTranslation();
  // A click flips the chip to "Reconnecting…"; it resets the instant `error` changes (success unmounts the chip, a
  // re-fail renders it idle), so it can never get stuck.
  const [reconnectRequested, setReconnectRequested] = useState(false);
  useEffect(() => {
    setReconnectRequested(false);
  }, [error]);

  if (!source) return null;

  if (source === "network") {
    return (
      <DesktopStatusChip
        icon={CloudOff}
        testId="desktop-offline-indicator"
        data={{ "data-offline-source": source }}
        message={t("library.offline.indicatorLabel")}
        sign={t("library.offline.indicator")}
      />
    );
  }

  const message =
    source === "sync"
      ? t("library.offline.syncIndicatorRetryLabel")
      : t("library.offline.indicatorRetryLabel");
  const sign =
    source === "sync"
      ? t("library.offline.syncIndicator")
      : t(reconnectRequested ? "library.offline.reconnecting" : "library.offline.indicator");
  return (
    <DesktopStatusChip
      icon={source === "sync" ? RefreshCw : CloudOff}
      testId="desktop-offline-indicator"
      data={{ "data-offline-source": source }}
      message={message}
      sign={sign}
      onClick={() => {
        setReconnectRequested(true);
        reload();
      }}
    />
  );
}

const TOAST_KEYS: Record<DesktopOfflineSource, { title: string; body: string }> = {
  network: { title: "library.offline.toastTitle", body: "library.offline.toastBody" },
  library: { title: "library.offline.toastTitle", body: "library.offline.toastBody" },
  sync: { title: "library.offline.syncToastTitle", body: "library.offline.syncToastBody" },
};

export function DesktopOfflineNotice() {
  const { source } = useOfflineSource();
  const { t } = useTranslation();
  // OS-offline and library-offline are one state for the person: switching between them says nothing new.
  const variant = source === "sync" ? "sync" : source ? "offline" : null;
  const keys = TOAST_KEYS[source ?? "network"];
  useDesktopOfflineNotice({
    id: OFFLINE_TOAST_ID,
    variant,
    title: t(keys.title),
    body: t(keys.body),
    onEdge: (kind) => offlineLog.info(`[desktop-offline-notice] ${kind}${kind === "show" ? ` source=${source}` : ""}`),
  });
  return null;
}

export default DesktopOfflineIndicator;
