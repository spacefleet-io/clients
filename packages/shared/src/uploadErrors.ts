import { isGuaranteeWithdrawalPendingError } from "./guaranteeWithdrawal";
import { isTransientStorageTransportError } from "./storageTunnel";

/** What a failed upload means for what is left to send (INGS-RESUME-01). `paused`: the account's request to go back to the free plan is open (ACCT-PLAN-13). */
export type UploadFailure = "connection" | "sign-in" | "quota" | "paused" | "file";

const CONNECTION_MESSAGE = /network request failed|placement_moving|upload_quota_unavailable|^ws_|^tunnel_/i;

/** Only a failure of the file itself may set it aside, so anything the network or the server can cause is named here. */
export const classifyUploadError = (error: unknown): UploadFailure => {
  const message = error instanceof Error ? error.message : String(error);
  const status = (error as { status?: unknown } | null)?.status;
  // Before the rest: wrapped in a `TUNNEL_…` message it would read as a lost connection and be sent again forever.
  if (isGuaranteeWithdrawalPendingError(error)) return "paused";
  if (/quota_exceeded/i.test(message)) return "quota";
  if (status === 401) return "sign-in";
  // 0: no answer came in time.
  if (typeof status === "number" && (status === 0 || status >= 500 || status === 408 || status === 429)) return "connection";
  if (error instanceof Error && error.name === "TimeoutError") return "connection";
  if (isTransientStorageTransportError(error) || CONNECTION_MESSAGE.test(message)) return "connection";
  return "file";
};
