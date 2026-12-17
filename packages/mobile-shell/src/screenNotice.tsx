/**
 * The notice a screen shows as it moves the user away (UX-CRASH-02 "this title is no longer in your library",
 * UX-CRASH-03 "this page couldn't be shown") on the phone and TV apps. Anything may ask (`showScreenNotice` in
 * ./screenNoticeBus); the one `MobileScreenNoticeHost` mounted at the app's root draws it as a passing notice
 * (UX-NOTICE-01), over whatever screen the user lands on.
 */
import React, { useEffect } from "react";
import { NOTICE_TIMINGS } from "@space/notify-core/kinds";
import { useTranslation } from "./i18n";
import { scopeLogger } from "./logger";
import { useNoticeQueue } from "./notice-queue";
import { MobileNoticeToast } from "./components/mobile-notice-toast";
import { listenScreenNotices, type ScreenNoticeKey } from "./screenNoticeBus";

const log = scopeLogger("screen");

/** Mount once at the app's root (phone and TV), above the navigator. */
export const MobileScreenNoticeHost = () => {
  const { t } = useTranslation();
  const notices = useNoticeQueue<ScreenNoticeKey>({
    keyOf: (key) => key,
    durationMs: NOTICE_TIMINGS.headsUpMs,
    onDismiss: (key, reason) => log.info("screen.notice_dismissed", { key, reason }),
  });
  const { show } = notices;
  useEffect(() => listenScreenNotices(show), [show]);
  if (!notices.current) return null;
  const title = t(notices.current);
  return (
    <MobileNoticeToast
      title={title}
      accessibilityLabel={title}
      closeLabel={t("tvShell.dialog.close")}
      onOpen={() => notices.dismiss("closed")}
      onClose={() => notices.dismiss("closed")}
      testID="screen-notice"
    />
  );
};
