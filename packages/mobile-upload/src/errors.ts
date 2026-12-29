import { isTransientStorageTransportError } from "@space/shared/storageTunnel";

/** What a failed upload means for the queue (INGS-RESUME-01). */
export type UploadFailure = "connection" | "sign-in" | "quota" | "file";

const CONNECTION_MESSAGE = /network request failed|placement_moving|upload_quota_unavailable|^ws_|^tunnel_/i;

/** Only a failure of the file itself may set it aside, so anything the network or the server can cause is named here. */
export const classifyUploadError = (error: unknown): UploadFailure => {
  const message = error instanceof Error ? error.message : String(error);
  const status = Number((error as { status?: unknown } | null)?.status);
  if (/quota_exceeded/i.test(message)) return "quota";
  if (status === 401) return "sign-in";
  if (status >= 500 || status === 408 || status === 429) return "connection";
  if (isTransientStorageTransportError(error) || CONNECTION_MESSAGE.test(message)) return "connection";
  return "file";
};
