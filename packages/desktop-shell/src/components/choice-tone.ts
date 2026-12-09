import type { ChoiceTone } from "@space/shared/choiceTone";

export { ERROR_REPORTS_TONES, type ChoiceTone } from "@space/shared/choiceTone";

/** The computer's look for each tone (`@space/shared/choiceTone`): the radio dot alone shows the pick. */
export const CHOICE_TONE_CLASS: Record<ChoiceTone, string> = {
  nudge: "border-primary/60 bg-primary/10 text-primary",
  quiet: "border-border text-muted-foreground",
};
