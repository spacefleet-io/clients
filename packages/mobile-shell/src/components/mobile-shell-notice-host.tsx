import React, { useCallback, useEffect } from "react";
import type { SpaceAppId } from "@space/shared/appScope";
import {
  deviceAppStoreMoveDue,
  openAppStore,
  recordAppStoreMoveDismissal,
  useAppStoreMoveNotice,
  type AppStoreMoveStorage,
} from "../appStoreMove";
import { founderWatch, useFounderWatch, type FounderWatch } from "../founder";
import { useTranslation } from "../i18n";
import { useNoticeQueue } from "../notice-queue";
import { MobileAppStoreMoveNotice } from "./mobile-app-store-move";
import { MobileFounderNotice } from "./mobile-founder";

type ShellNoticeKind = "founder" | "appstore";

type MobileShellNoticeHostProps = {
  app: SpaceAppId;
  /** The signed-in session's token; null when signed out. */
  token: string | null | undefined;
  /** True while another screen covers the shell (the player): the notice waits, unseen and without a timer. */
  held?: boolean;
  /** The founder card was tapped: the shell opens Settings, where the badge is. */
  onOpenFounder: () => void;
  /** The app's AsyncStorage: remembers an answered "now on the App Store" notice (REL-MOB-10). */
  storage: AppStoreMoveStorage;
  watch?: FounderWatch;
  appStoreMoveDue?: () => boolean;
};

/**
 * The notices of a shell with no notice line of its own (Parrot's phone), one at a time in one queue (UX-NOTICE-01/03):
 * - the founder notice (WAIT-FOUND-04): keeps the founder watch current for `token`, shows once, and however it
 *   leaves marks it seen on the API, so no device shows it again;
 * - "now on the App Store" on an iPhone TestFlight build (REL-MOB-10): tapping it opens the App Store page; opened or
 *   closed, it never shows again on this install.
 */
export const MobileShellNoticeHost = ({
  app,
  token,
  held = false,
  onOpenFounder,
  storage,
  watch = founderWatch,
  appStoreMoveDue = deviceAppStoreMoveDue,
}: MobileShellNoticeHostProps) => {
  const { i18n } = useTranslation();
  const notices = useNoticeQueue<ShellNoticeKind>({
    keyOf: (kind) => kind,
    onDismiss: (kind, reason) => {
      if (kind === "appstore") {
        void recordAppStoreMoveDismissal(storage, reason);
        return;
      }
      console.info("[founder] notice dismissed", JSON.stringify({ reason }));
      if (token) void watch.noticeSeen(token);
    },
  });
  const { show, setHeld } = notices;
  useEffect(() => setHeld(held), [setHeld, held]);
  useFounderWatch(token, () => show("founder"), watch);
  const showAppStoreMove = useCallback(() => show("appstore"), [show]);
  useAppStoreMoveNotice({ signedIn: Boolean(token), storage, show: showAppStoreMove, due: appStoreMoveDue });
  if (notices.current === "appstore") {
    return (
      <MobileAppStoreMoveNotice
        onOpen={() => {
          notices.dismiss("opened");
          void openAppStore(app);
        }}
        onClose={() => notices.dismiss("closed")}
      />
    );
  }
  if (notices.current === "founder") {
    return (
      <MobileFounderNotice
        language={i18n.language}
        onOpen={() => {
          notices.dismiss("opened");
          onOpenFounder();
        }}
        onClose={() => notices.dismiss("closed")}
      />
    );
  }
  return null;
};
