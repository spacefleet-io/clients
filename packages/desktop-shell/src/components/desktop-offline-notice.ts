/**
 * The passing "offline" notice of a desktop app (UX-NOTICE-02): a toast from the shared Toaster, said once when the app
 * goes offline and taken back when it is online again. The lasting sign is a `DesktopStatusChip`. Mount it once at the
 * app level: a screen that remounts would say it again.
 */
import { useEffect, useRef } from "react";
import { offlineNoticeEdge } from "@space/shared/offlineNotice";
import { toast } from "@space/ui";

export const useDesktopOfflineNotice = <V extends string>({
  id,
  variant,
  title,
  body,
  onEdge,
}: {
  id: string;
  /** Why the app is offline, or null when it is online. */
  variant: V | null;
  title: string;
  body: string;
  onEdge?: (kind: "show" | "withdraw") => void;
}) => {
  const last = useRef<V | null>(null);
  useEffect(() => {
    const edge = offlineNoticeEdge(last.current, variant);
    last.current = variant;
    if (!edge) return;
    onEdge?.(edge.kind);
    toast.dismiss(id);
    if (edge.kind === "show") toast.warning(title, { id, description: body });
  }, [variant, id, title, body, onEdge]);
};
