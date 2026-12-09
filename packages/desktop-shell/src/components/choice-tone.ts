/**
 * How a setup choice row looks whatever is picked: "nudge" is drawn in the app's accent, "quiet" in grey. The radio dot
 * alone shows the pick, so the answer a setup wants to nudge toward stands out even while the other one is preselected.
 */
export type ChoiceTone = "nudge" | "quiet";

export const CHOICE_TONE_CLASS: Record<ChoiceTone, string> = {
  nudge: "border-primary/60 bg-primary/10 text-primary",
  quiet: "border-border text-muted-foreground",
};

/**
 * REL-LOG-06: the error-reports question on Badger's and Parrot's computer setup. "Do not send" stays preselected
 * (reporting is opt-in) but grey; "Send" is in the accent colour.
 */
export const ERROR_REPORTS_TONES: Record<"on" | "off", ChoiceTone> = { on: "nudge", off: "quiet" };
