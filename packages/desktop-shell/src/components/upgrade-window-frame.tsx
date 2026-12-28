import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, cn } from "@space/ui";
import badgerWave from "../assets/badger-wave.webp";
import parrotSit from "../assets/parrot-sit.webp";

export const MainButton = ({ testId, disabled, onClick, children }: { testId: string; disabled?: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    data-testid={testId}
    disabled={disabled}
    onClick={onClick}
    className="mt-4 flex w-full items-center justify-center gap-2 rounded-[14px] bg-primary p-[15px] text-[17px] font-bold text-[hsl(231_40%_10%)] shadow-[0_8px_26px_hsl(var(--primary)/0.3)] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-default disabled:opacity-[0.38] disabled:hover:brightness-100"
  >
    {children}
  </button>
);

export const SecondButton = ({ testId, disabled, onClick, children }: { testId: string; disabled?: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    data-testid={testId}
    disabled={disabled}
    onClick={onClick}
    className="mx-auto mt-3.5 block rounded px-3 text-[14.5px] text-[hsl(228_20%_80%)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
  >
    {children}
  </button>
);

type UpgradeWindowFrameProps = {
  app: "badger" | "parrot";
  testIdPrefix: string;
  mode?: string;
  step?: string;
  title: string;
  body: string;
  closeLabel: string;
  closeDisabled: boolean;
  /** A click outside does not close it. */
  locked: boolean;
  /** Shows Stancer's card form: a native view, which cannot scroll with the window, so the mascot gives way sooner. */
  card?: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** The window with the mascot on top, shared by the upgrade and the automatic plan's offer. */
export const UpgradeWindowFrame = ({
  app,
  testIdPrefix,
  mode,
  step,
  title,
  body,
  closeLabel,
  closeDisabled,
  locked,
  card = false,
  onClose,
  children,
}: UpgradeWindowFrameProps) => (
  <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent
      hideCloseButton
      overlayClassName="z-110"
      data-testid={`${testIdPrefix}-dialog`}
      data-mode={mode}
      data-step={step}
      onInteractOutside={(event) => {
        if (locked) event.preventDefault();
      }}
      className={cn(
        "z-110 mt-10 block max-w-[560px] overflow-visible rounded-3xl border border-[hsl(231_14%_31%)] bg-[linear-gradient(hsl(232_22%_21%),hsl(232_24%_15%))] p-0 text-center shadow-[0_30px_80px_#000a,0_0_0_1px_hsl(var(--primary)/0.15)]",
        card ? "[@media(max-height:1049px)]:mt-0" : "[@media(min-height:760px)_and_(max-height:899px)]:mt-6 [@media(max-height:759px)]:mt-0",
      )}
    >
      <img
        src={app === "badger" ? badgerWave : parrotSit}
        alt=""
        className={cn(
          "pointer-events-none absolute -top-[98px] left-1/2 h-44 -translate-x-1/2 drop-shadow-[0_10px_20px_#0008]",
          card
            ? "[@media(max-height:1049px)]:hidden"
            : "[@media(max-height:899px)]:-top-[62px] [@media(max-height:899px)]:h-28 [@media(max-height:759px)]:hidden",
        )}
      />
      <button
        type="button"
        aria-label={closeLabel}
        data-testid={`${testIdPrefix}-close`}
        disabled={closeDisabled}
        onClick={onClose}
        className="absolute right-4 top-3.5 z-10 text-[hsl(228_20%_76%)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
      >
        <X className="h-6 w-6" aria-hidden />
      </button>
      <div
        className={cn(
          "max-h-[calc(100vh-132px)] overflow-y-auto [scrollbar-color:hsl(231_14%_40%)_transparent] [scrollbar-width:thin] px-9 pb-6 pt-[92px]",
          card
            ? "[@media(max-height:1049px)]:max-h-[calc(100vh-32px)] [@media(max-height:1049px)]:pt-9"
            : "[@media(min-height:760px)_and_(max-height:899px)]:max-h-[calc(100vh-92px)] [@media(min-height:760px)_and_(max-height:899px)]:pt-[58px] [@media(max-height:759px)]:max-h-[calc(100vh-32px)] [@media(max-height:759px)]:pt-9",
        )}
      >
        <DialogTitle className="mb-2 text-[26px] font-bold leading-[1.2] tracking-[-0.01em]">{title}</DialogTitle>
        <DialogDescription className="mb-5 text-[15px] text-[hsl(228_20%_80%)]">{body}</DialogDescription>
        {children}
      </div>
    </DialogContent>
  </Dialog>
);
