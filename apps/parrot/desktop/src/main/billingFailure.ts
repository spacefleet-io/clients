import { ApiError } from "@space/shared/api";
import { isNetworkFailure } from "@space/shared/signInError";
import type { ParrotBillingResult } from "../shared/ipc";

export type ParrotBillingFailure = {
  /** The line for `parrot-main.log`. */
  line: string;
  /** Sent as an error report of its own while reports are on (REL-LOG-06): only a failure that is a fault. */
  reported: boolean;
  result: Extract<ParrotBillingResult<never>, { ok: false }>;
};

/**
 * What a failed billing call (ACCT-PAY-01) logs and gives the window. The API's error code travels back as `code`
 * (`request_failed` for anything else), with `excessBytes` for a `library_too_large` refusal (ACCT-PLAN-08). A call
 * that never reached the server (the device's network: "fetch failed", DNS, refused) is not a fault: its line stays in
 * `parrot-main.log` and is never reported, and `unreachable` lets the window log its own line at info too.
 */
export const billingFailure = (name: string, error: unknown): ParrotBillingFailure => {
  const message = error instanceof Error ? error.message : String(error);
  const code = /^[a-z][a-z0-9_]*$/.test(message) ? message : "request_failed";
  const detail = `${code}${code === message ? "" : ` (${message})`}`;
  if (isNetworkFailure(error)) {
    return { line: `[billing] ${name} could not reach the server: ${detail}`, reported: false, result: { ok: false, code, unreachable: true } };
  }
  const excessBytes = error instanceof ApiError ? Number(error.payload.excessBytes) : Number.NaN;
  const result = Number.isFinite(excessBytes) && excessBytes > 0 ? { ok: false as const, code, excessBytes } : { ok: false as const, code };
  return { line: `[billing] ${name} failed: ${detail}`, reported: true, result };
};
