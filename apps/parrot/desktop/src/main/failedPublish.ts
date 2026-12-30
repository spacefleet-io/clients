import { isNetworkFailure } from "@space/shared/signInError";
import type { ParrotLibraryResult } from "../shared/ipc";

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * What a library save that failed answers, after going back to the server's library: the local copy may hold what the
 * server never got. Without an answer (no network, or the computer slept while the save was on its way, and then the
 * server may well hold it) the line stays in the log file through `failRead` and the answer says `unreachable`, so the
 * window does not report it either (REL-LOG-06).
 */
export const failedPublish = async (
  { failRead, reload }: { failRead: (line: string, error: unknown) => void; reload: () => Promise<ParrotLibraryResult> },
  { label, what, error }: { label: string; what: string; error: unknown }
): Promise<ParrotLibraryResult & { ok: false }> => {
  failRead(`[${label}] could not publish ${what}`, error);
  // A failed reload logs its own line.
  await reload();
  return { ok: false, error: errorText(error), ...(isNetworkFailure(error) ? { unreachable: true } : {}) };
};
