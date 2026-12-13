import React from "react";
import { useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { MobileNoticeToast } from "./mobile-notice-toast";

type MobileAppStoreMoveNoticeProps = {
  /** Tapping the card: the shell opens the app's App Store page. */
  onOpen: () => void;
  onClose: () => void;
};

/**
 * "{App} is now on the App Store" (REL-MOB-10) on an iPhone TestFlight build, drawn as the shell's floating notice
 * (UX-NOTICE-01). The shell's queue owns the timer and remembers an opened or closed notice.
 */
export const MobileAppStoreMoveNotice = ({ onOpen, onClose }: MobileAppStoreMoveNoticeProps) => {
  const { t } = useTranslation();
  const app = useMobileShellTheme().brandName;
  const title = t("appStoreMove.title", { app });
  const hint = t("appStoreMove.hint", { app });
  return (
    <MobileNoticeToast
      testID="app-store-move-notice"
      title={title}
      hint={hint}
      accessibilityLabel={`${title}. ${hint} ${t("appStoreMove.opens")}`}
      closeLabel={t("appStoreMove.close")}
      onOpen={onOpen}
      onClose={onClose}
    />
  );
};
