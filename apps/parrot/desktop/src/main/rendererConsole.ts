import { scrubText } from "@space/error-report/scrub";

/**
 * The info lines of the window that `parrot-main.log` keeps. Where measuring the library's tempos again stands
 * (PAR-FIELD-03, `remeasureReport` in the renderer's bpm.ts). What a window drop held and why a file drag was not taken
 * (UX-ADD-01, `useWindowFileDrop` in `@space/desktop-shell/window-drop`): ordinary use, so info and never an error report
 * (REL-LOG-06), yet the only trace a drop that "doesn't work" leaves. Only counts, fixed words, the hook's own element
 * marks and the drag's MIME types vary in them, so a line of exactly one of these shapes holds nothing to scrub and is
 * written whole (the scrubber would take "v1 → v3", "song(s)", "image(s)" and "file's" for names). Other info and debug
 * lines stay in the window's console.
 */
const DRAG_TYPES = String.raw`\[(?:"[A-Za-z0-9/._+-]+"(?:,"[A-Za-z0-9/._+-]+")*)?\]`;
const KEPT_INFO = [
  /^\[bpm\] detector v\d+ → v\d+: \d+ song\(s\) to measure again \(\d+ with a tempo from the file's tags, \d+ longer than \d+ min measured from \d+ min of their middle\), \d+ already measured again(?:, \d+ not read this session \(tried again next launch\))?; kept as they are: \d+ typed by the user; skipped: \d+ with no stored file$/,
  /^\[window-drop\] \d+ importable, \d+ image\(s\) left out, \d+ refused$/,
  new RegExp(
    String.raw`^\[window-drop\] file drag not taken: (?:stands aside for <[a-z][a-z0-9]*(?: (?:role|data-testid|data-window-drop)="[A-Za-z0-9_-]+")*> on screen|stands aside: the app asked it to stand aside|the drag started inside the window|no "Files" in the drag, deciding at the drop|not a file drag); types ${DRAG_TYPES}$`
  ),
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
