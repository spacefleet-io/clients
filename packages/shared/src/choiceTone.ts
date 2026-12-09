/**
 * How a setup answer looks whatever is picked, on every platform (computer, phone, TV): "nudge" is drawn in the app's
 * accent, "quiet" in grey. The pick itself is shown by the radio (or, on TV, the remote's focus) alone, so the answer a
 * setup wants to nudge toward stands out even while the other one is preselected. Each shell maps a tone to its own
 * look (`CHOICE_TONE_CLASS` in `@space/desktop-shell`, `MobileSetupChoices` and `PairingButton` in `@space/mobile-shell`).
 */
export type ChoiceTone = "nudge" | "quiet";

/**
 * REL-LOG-06: the error-reports question of every setup (Badger and Parrot computers and phones, Badger TV). "Do not
 * send" stays preselected (reporting is opt-in) but quiet; "Send" is in the accent colour. No "Recommended" badge.
 */
export const ERROR_REPORTS_TONES: Record<"on" | "off", ChoiceTone> = { on: "nudge", off: "quiet" };
