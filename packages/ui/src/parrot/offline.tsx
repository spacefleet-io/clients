// Parrot's "Save offline" pieces (PAR-OFFL-01/02/03), shared by every Parrot app that keeps songs offline on a
// web-technology screen (the desktop app today): the mark on a kept song's row, and the question asking which copy to
// keep. The keep button and the line under a kept item are in ../keep-offline, shared with Dodo. They take translated
// text and callbacks only; downloading is the app's job. The web player keeps nothing (PAR-OFFL-03 platform-only), so
// it shows none of them.
import { CircleCheck, LoaderCircle } from "lucide-react";
import { Button } from "../button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../dialog";
import type { KeepState } from "../keep-offline";

/**
 * A song row's offline mark (PAR-PLAY-14): a small green tick once the song is on this device, a turning circle while it
 * downloads, nothing otherwise. Only a state, never a button: keeping is the row's "…" menu.
 */
export function ParrotKeptMark({ state, labels, testId = "song-kept-mark" }: { state: KeepState; labels: { kept: string; keeping: string }; testId?: string }) {
  if (state === "off") return null;
  const label = state === "kept" ? labels.kept : labels.keeping;
  return (
    <span role="img" aria-label={label} title={label} className="flex size-8 shrink-0 items-center justify-center text-primary" data-testid={testId} data-keep-state={state}>
      {state === "kept" ? <CircleCheck className="size-3.5" aria-hidden /> : <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
    </span>
  );
}

/** One copy the question offers: its format ("FLAC", "MP3 320 kbps") and the space it would take, already written. */
export type ParrotKeepChoice = { key: string; label: string; detail: string };

/** Asks once which copy to keep when the songs have more than one besides the light copy (PAR-OFFL-02). */
export function ParrotKeepChoiceDialog({
  open,
  title,
  body,
  choices,
  cancelLabel,
  onPick,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: string;
  choices: ParrotKeepChoice[];
  cancelLabel: string;
  onPick: (key: string) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-md" closeLabel={cancelLabel} data-testid="keep-choice-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {choices.map((choice) => (
            <button
              key={choice.key}
              type="button"
              onClick={() => onPick(choice.key)}
              className="flex items-center justify-between rounded-lg border border-border bg-secondary/40 px-4 py-3 text-left transition-colors hover:border-primary hover:bg-secondary"
              data-testid="keep-choice"
              data-choice={choice.key}
            >
              <span className="font-semibold">{choice.label}</span>
              <span className="text-sm text-muted-foreground">{choice.detail}</span>
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {cancelLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
