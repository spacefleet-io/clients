/**
 * The API's answer when a library snapshot's base version is stale: HTTP 409 (ApiError or anything carrying `status`).
 * A 409 `library_format_downgrade` is not one: the account's library is in a newer format than this build writes,
 * so replaying on it fails the same way; this build must update instead (LIB-FMT-05, LIB-FMT-09).
 */
export const isLibraryPublishConflict = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "status" in error &&
  error.status === 409 &&
  !("payload" in error && (error.payload as { error?: unknown } | null)?.error === "library_format_downgrade");
