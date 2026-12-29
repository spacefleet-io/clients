/**
 * `guarantee_withdrawal_pending` handling (ACCT-PLAN-13).
 *
 * While a request to go back to the free plan is open, the server refuses every upload with 409
 * `{ error: "guarantee_withdrawal_pending" }`. It reaches an app as a `StorageTunnelError`, as a plain `Error(code)`
 * from the upload WebSocket, or inside a longer message, so the code alone decides, never the status.
 */
export const GUARANTEE_WITHDRAWAL_PENDING_CODE = "guarantee_withdrawal_pending";

export const isGuaranteeWithdrawalPendingError = (err: unknown): boolean => {
  if (typeof err === "string") return err.includes(GUARANTEE_WITHDRAWAL_PENDING_CODE);
  if (!err || typeof err !== "object") return false;
  const { message, payload } = err as { message?: unknown; payload?: { error?: unknown } | null };
  return payload?.error === GUARANTEE_WITHDRAWAL_PENDING_CODE || (typeof message === "string" && message.includes(GUARANTEE_WITHDRAWAL_PENDING_CODE));
};
