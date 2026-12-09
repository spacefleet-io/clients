/**
 * The look of the desktop update modal (REL-UPD-08), shared by every question drawn in that design: the update
 * modal itself (`@space/desktop-shell` `DesktopUpdatePrompt`) and the stream limit question (ACCT-STREAM-02,
 * `stream-slot-prompt.tsx`). One card, one backdrop, one title row with its icon, one message line, the content and a
 * button row — so the two never drift apart.
 *
 * - `locked`: nothing closes the modal (no ×, Escape and a click outside do nothing), for work that must not be cut.
 * - `initialFocus`: the button that takes the focus on open (the primary action, never a destructive one).
 * - `onDismiss`: ×, Escape or a click outside while not locked.
 */
import type { ComponentType, ReactNode, RefObject } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";

export type PromptModalProps = {
  testId: string;
  /** `data-view` on the card (the update modal's step). */
  view?: string;
  role?: "dialog" | "alertdialog";
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  /** `destructive` for a failure; the icon spins while `spinning`. */
  tone?: "primary" | "destructive";
  spinning?: boolean;
  title: ReactNode;
  /** The line under the title; none = the title says it all. */
  message?: ReactNode;
  messageTestId?: string;
  /** The × button's accessible label (defaults to the app's "Close"). */
  closeLabel?: string;
  locked?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  /** Between the message and the buttons. */
  children?: ReactNode;
  /** The button row; null = none (while locked work runs). */
  footer: ReactNode | null;
};

export function PromptModal({
  testId,
  view,
  role = "dialog",
  icon: Icon,
  tone = "primary",
  spinning = false,
  title,
  message,
  messageTestId,
  closeLabel,
  locked = false,
  initialFocus,
  onDismiss,
  children,
  footer,
}: PromptModalProps) {
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !locked) onDismiss();
      }}
    >
      <DialogContent
        data-testid={testId}
        data-view={view}
        role={role}
        // Wide enough for three buttons in French ("Me le rappeler plus tard"); the footer wraps rather than overflow.
        className="max-w-lg"
        hideCloseButton={locked}
        {...(closeLabel === undefined ? {} : { closeLabel })}
        {...(message === undefined ? { "aria-describedby": undefined } : {})}
        onEscapeKeyDown={(event) => {
          if (locked) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (locked) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          if (!initialFocus?.current) return;
          event.preventDefault();
          initialFocus.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon className={`size-5 shrink-0 ${tone === "destructive" ? "text-destructive" : "text-primary"} ${spinning ? "animate-spin" : ""}`} aria-hidden />
            {title}
          </DialogTitle>
          {message === undefined ? null : (
            <DialogDescription className="text-foreground" data-testid={messageTestId}>
              {message}
            </DialogDescription>
          )}
        </DialogHeader>
        {children}
        {footer === null ? null : <DialogFooter className="gap-2 sm:flex-wrap sm:gap-2">{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
