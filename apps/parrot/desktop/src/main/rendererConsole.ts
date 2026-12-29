import { windowConsoleLine } from "@space/error-report/desktop-report-context";

/**
 * The info line only Parrot's window prints that `parrot-main.log` keeps: where measuring the library's tempos again
 * stands (PAR-FIELD-03, `remeasureReport` in the renderer's bpm.ts). It holds only counts and fixed words.
 */
const KEPT_INFO = [
  /^\[bpm\] detector v\d+ → v\d+: \d+ song\(s\) to measure again \(\d+ with a tempo from the file's tags, \d+ longer than \d+ min measured from \d+ min of their middle\), \d+ already measured again(?:, \d+ not read this session \(tried again next launch\))?; kept as they are: \d+ typed by the user; skipped: \d+ with no stored file$/,
];

/** A line the window printed, as the line `parrot-main.log` keeps. */
export const rendererConsoleLine = (level: string, message: string): string | null => windowConsoleLine(level, message, KEPT_INFO);
