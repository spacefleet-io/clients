// "Save offline" on a web-technology screen, shared by the apps that keep things on the computer (Parrot's music,
// Dodo's books): the button that keeps or removes an item, and the line saying how much space a kept one takes. They
// take translated text and callbacks only; downloading is the app's job.
import { CircleCheck, Download, LoaderCircle } from "lucide-react";
import { Button } from "./button";
import { cn } from "./utils";

/** Where an item is: not kept, still downloading, or all on this device. */
export type KeepState = "off" | "downloading" | "kept";

/**
 * The keep toggle: a download arrow while not kept, a turning circle while the item downloads, a green tick once it is
 * all here. Pressing it keeps the item, or turns keeping off. `held` = an item kept only because another one holds it
 * (a song of a kept album): it shows that state but cannot be turned off on its own.
 */
export function KeepButton({
  state,
  labels,
  onToggle,
  held = false,
  size = "md",
  testId = "keep-toggle",
}: {
  state: KeepState;
  labels: { keep: string; remove: string; held?: string };
  onToggle: () => void;
  held?: boolean;
  size?: "sm" | "md";
  testId?: string;
}) {
  const label = held && labels.held ? labels.held : state === "off" ? labels.keep : labels.remove;
  const icon = size === "sm" ? "size-4" : "size-5";
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn(size === "sm" ? "size-8" : "size-10", state === "off" ? "text-muted-foreground" : "text-primary", held && "disabled:opacity-100")}
      aria-label={label}
      aria-pressed={state !== "off"}
      title={label}
      onClick={onToggle}
      disabled={held}
      data-testid={testId}
      data-keep-state={state}
      data-keep-held={held || undefined}
    >
      {state === "off" ? (
        <Download className={icon} aria-hidden />
      ) : state === "downloading" ? (
        <LoaderCircle className={cn(icon, "animate-spin")} aria-hidden />
      ) : (
        <CircleCheck className={icon} aria-hidden />
      )}
    </Button>
  );
}

/**
 * The line under a kept item's title: "Kept on this computer · 340 MB", or how far its download is. A span shown as its
 * own line, so it can sit inside a page header's detail paragraph.
 */
export function KeptLine({ text, testId = "kept-line" }: { text: string; testId?: string }) {
  return (
    <span className="mt-2 flex w-fit items-center gap-1.5 text-xs font-semibold text-primary" data-testid={testId}>
      <Download className="size-3.5" aria-hidden />
      {text}
    </span>
  );
}
