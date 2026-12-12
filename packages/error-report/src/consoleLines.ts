/**
 * UX-SUP-05: a desktop window's console lines reach main (and from there the feedback log, the report trail) as the
 * text Electron gives them, where every object argument reads "[object Object]". The window therefore prints a call
 * that carries objects as one line of text, the objects as `key=value` fields ({@link logFieldsLineOf}), so the
 * fields survive the trip and the scrubber can keep the code-shaped values and drop names, paths and ids.
 */
import { logFieldsLineOf } from "./logReports";

const argumentTextOf = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (Array.isArray(value)) {
    try {
      return JSON.stringify(value);
    } catch {
      return "[unserializable]";
    }
  }
  if (typeof value === "object" && value !== null) return logFieldsLineOf("", value);
  return String(value);
};

/** One console call's arguments as one line: text as it is, objects as fields, errors as `Name: message`. */
export const consoleLineOf = (args: readonly unknown[]): string => args.map(argumentTextOf).filter(Boolean).join(" ");

const PRINTF_PATTERN = /%[sdifoOc]/;
const CONSOLE_METHODS = ["debug", "log", "info", "warn", "error"] as const;

/**
 * Makes `target`'s console methods print a call that carries an object as one line ({@link consoleLineOf}). A call
 * of text, numbers and errors only (an error reaches main as `Name: message` and keeps its stack in the window's
 * devtools), or one with a `%` format (its arguments fill the format), goes through as it is.
 */
export function installConsoleLines(target: Console = console): void {
  for (const method of CONSOLE_METHODS) {
    const original = target[method].bind(target);
    target[method] = (...args: unknown[]) => {
      const passThrough =
        args.every((arg) => arg === null || arg instanceof Error || (typeof arg !== "object" && typeof arg !== "function")) ||
        (typeof args[0] === "string" && PRINTF_PATTERN.test(args[0]));
      if (passThrough) original(...args);
      else original(consoleLineOf(args));
    };
  }
}
