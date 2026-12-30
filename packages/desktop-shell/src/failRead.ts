import { isNetworkFailure } from "@space/shared/signInError";

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Logs a failed call to the server, mostly reads nobody asked for (at start, when the window comes back). One that never
 * reached the server is the computer's network, not a fault: its line stays in the app's log file (`log`). Any other failure is
 * reported (`fail`, REL-LOG-06).
 */
export const createFailRead =
  ({ log, fail }: { log: (line: string) => void; fail: (line: string) => void }) =>
  (line: string, error: unknown): void => {
    if (isNetworkFailure(error)) log(`${line} (server not reached): ${errorText(error)}`);
    else fail(`${line}: ${errorText(error)}`);
  };
