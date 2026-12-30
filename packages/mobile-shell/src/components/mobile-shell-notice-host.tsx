import React, { useEffect } from "react";
import { founderWatch, useFounderWatch, type FounderWatch } from "../founder";
import { useTranslation } from "../i18n";
import { useNoticeQueue } from "../notice-queue";
import { MobileFounderNotice } from "./mobile-founder";

type ShellNoticeKind = "founder";

type MobileShellNoticeHostProps = {
  /** The signed-in session's token; null when signed out. */
  token: string | null | undefined;
  /** True while another screen covers the shell (the player): the notice waits, unseen and without a timer. */
  held?: boolean;
  /** The founder card was tapped: the shell opens Settings, where the badge is. */
  onOpenFounder: () => void;
  watch?: FounderWatch;
};

/**
 * The notices of a shell with no notice line of its own (Parrot's phone), one at a time in one queue (UX-NOTICE-01/03).
 * Today that is the founder notice (WAIT-FOUND-04): it keeps the founder watch current for `token`, shows once, and
 * however it leaves marks it seen on the API, so no device shows it again.
 */
export const MobileShellNoticeHost = ({ token, held = false, onOpenFounder, watch = founderWatch }: MobileShellNoticeHostProps) => {
  const { i18n } = useTranslation();
  const notices = useNoticeQueue<ShellNoticeKind>({
    keyOf: (kind) => kind,
    onDismiss: (_kind, reason) => {
      console.info("[founder] notice dismissed", JSON.stringify({ reason }));
      if (token) void watch.noticeSeen(token);
    },
  });
  const { show, setHeld } = notices;
  useEffect(() => setHeld(held), [setHeld, held]);
  useFounderWatch(token, () => show("founder"), watch);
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
