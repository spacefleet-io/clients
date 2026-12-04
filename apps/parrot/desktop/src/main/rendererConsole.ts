import { scrubText } from "@space/error-report/scrub";

/**
 * The info lines of the window that `parrot-main.log` keeps (PAR-FIELD-03): where measuring the library's tempos again
 * stands (`remeasureReport` in the renderer's bpm.ts). Only counts vary in it, so a line of exactly that shape holds
 * nothing to scrub and is written whole (the scrubber would take "v1 → v3", "song(s)" and "file's" for names). Other
 * info and debug lines stay in the window's console.
 */
const KEPT_INFO = [
  /^\[bpm\] detector v\d+ → v\d+: \d+ song\(s\) to measure again \(\d+ with a tempo from the file's tags, \d+ longer than \d+ min measured from \d+ min of their middle\), \d+ already measured again(?:, \d+ not read this session \(tried again next launch\))?; kept as they are: \d+ typed by the user; skipped: \d+ with no stored file$/,
];

/**
 * A line the window printed, as the line `parrot-main.log` keeps: every warning and error, and the info lines above.
 * A warning or error comes from the renderer and the libraries running there (a failed fetch prints its URL, a player
 * error the song's file), so it goes through the REL-LOG-06 scrubber before it is written, as the error log scrubs it
 * (UX-SUP-05).
 */
export function rendererConsoleLine(level: string, message: string): string | null {
  if (level === "info") return KEPT_INFO.some((shape) => shape.test(message)) ? `[renderer:info] ${message}` : null;
  if (level !== "error" && level !== "warning") return null;
  return `[renderer:${level}] ${scrubText(message)}`;
}
