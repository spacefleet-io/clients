/**
 * Why a file or an import failed, as a class the user can read (UX-JOBS-03). The importer stores the error as it came
 * (`ENOENT: no such file or directory, open '/home/…'`, a fetch error, "not an audio file Parrot imports: …"); the card
 * never shows that text, a path or a stack, only the sentence of its class (`jobs.reason.*`).
 */
export type ParrotImportFailureReason = "missing" | "unsupported" | "unreadable" | "network" | "conflict" | "other";

export function parrotImportFailureReason(error: string): ParrotImportFailureReason {
  if (/version_conflict|library_db_conflict/.test(error)) return "conflict";
  if (/\bENOENT\b|no such file|ENOTDIR/i.test(error)) return "missing";
  if (/not an audio file|no audio format/i.test(error)) return "unsupported";
  if (/\b(EACCES|EPERM|EISDIR|EIO|EBUSY)\b|unreadable|short_read|permission (denied|denial)/i.test(error)) return "unreadable";
  if (/fetch failed|network|socket|\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|ENETUNREACH)\b|timed? ?out|HTTP 5\d\d/i.test(error)) return "network";
  return "other";
}

/** The classes in the order their sentences are listed. */
export const PARROT_IMPORT_FAILURE_REASONS: readonly ParrotImportFailureReason[] = ["missing", "unsupported", "unreadable", "network", "conflict", "other"];
