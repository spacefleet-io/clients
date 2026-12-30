import React, { useEffect, useRef } from "react";
import { offlineNoticeEdge } from "@space/shared/offlineNotice";
import { founderWatch, useFounderWatch, type FounderWatch } from "../founder";
import { useTranslation } from "../i18n";
import { useNoticeQueue } from "../notice-queue";
import { MobileFounderNotice } from "./mobile-founder";
import { MobileNoticeToast } from "./mobile-notice-toast";

type ShellNoticeKind = "founder" | "offline";

type MobileShellNoticeHostProps = {
  /** The signed-in session's token; null when signed out. */
  token: string | null | undefined;
  /** True while another screen covers the shell (the player): the notice waits, unseen and without a timer. */
  held?: boolean;
  /** The founder card was tapped: the shell opens Settings, where the badge is. */
  onOpenFounder: () => void;
  /** Whether the server is out of reach, in a shell that says so (Dodo's phone). */
  offline?: boolean;
  /** The offline card was tapped: the shell tries to reconnect. */
  onReconnect?: () => void;
  watch?: FounderWatch;
};

/**
 * The notices of a shell with no notice line of its own (Parrot's and Dodo's phone), one at a time in one queue
 * (UX-NOTICE-01/03). The founder notice (WAIT-FOUND-04) keeps the founder watch current for `token`, shows once, and
 * however it leaves is marked seen on the API, so no device shows it again. The offline notice (UX-NOTICE-02) is said
 * once when the app goes offline and taken back when the connection returns.
 */
export const MobileShellNoticeHost = ({
  token,
  held = false,
  onOpenFounder,
  offline = false,
  onReconnect,
  watch = founderWatch,
}: MobileShellNoticeHostProps) => {
  const { i18n, t } = useTranslation();
  const notices = useNoticeQueue<ShellNoticeKind>({
    keyOf: (kind) => kind,
    onDismiss: (kind, reason) => {
      if (kind !== "founder") return;
      console.info("[founder] notice dismissed", JSON.stringify({ reason }));
      if (token) void watch.noticeSeen(token);
    },
  });
  const { show, withdraw, setHeld } = notices;
  useEffect(() => setHeld(held), [setHeld, held]);
  useFounderWatch(token, () => show("founder"), watch);
  const last = useRef<"offline" | null>(null);
  useEffect(() => {
    const next = offline ? "offline" : null;
    const edge = offlineNoticeEdge(last.current, next);
    last.current = next;
    if (edge?.kind === "show") show("offline");
    else if (edge) withdraw("offline");
  }, [offline, show, withdraw]);
  if (notices.current === "offline") {
    const title = t("offline.notice.network.title");
    const hint = t("offline.notice.network.hint");
    return (
      <MobileNoticeToast
        testID="offline-notice"
        title={title}
        hint={hint}
        accessibilityLabel={`${title}. ${hint} ${t("offline.indicator.retry")}`}
        closeLabel={t("offline.notice.close")}
        onOpen={() => {
          notices.dismiss("opened");
          onReconnect?.();
        }}
        onClose={() => notices.dismiss("closed")}
      />
    );
  }
  if (notices.current !== "founder") return null;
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
};
