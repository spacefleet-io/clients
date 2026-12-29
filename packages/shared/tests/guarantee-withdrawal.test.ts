/**
 * @test-id SHARED-GUARANTEE-WITHDRAWAL-001
 * @level unit
 * @req ACCT-PLAN-13
 * @why Until the refund every upload is refused with one code, which reaches the apps in several shapes; each must be
 *   recognised, or the app shows a generic failure and sends the file again.
 */
import { describe, expect, it } from "vitest";
import { isGuaranteeWithdrawalPendingError } from "../src/guaranteeWithdrawal";
import { StorageTunnelError } from "../src/storageTunnel";

const CODE = "guarantee_withdrawal_pending";

describe("isGuaranteeWithdrawalPendingError", () => {
  it.each([
    ["409 object", new StorageTunnelError(409, { error: CODE })],
    ["payload only", { status: 409, payload: { error: CODE }, message: "HTTP 409" }],
    ["bare code without a status", new Error(CODE)],
    ["wrapped code", new Error(`TUNNEL_UPLOAD_ACK_FAILED:${CODE}`)],
    ["stored text", `Error: ${CODE}`],
  ])("@req ACCT-PLAN-13 recognises the refusal: %s", (_label, error) => {
    expect(isGuaranteeWithdrawalPendingError(error)).toBe(true);
  });

  it.each([
    ["another 409", new StorageTunnelError(409, { error: "version_conflict" })],
    ["a full account", new Error("upload_quota_exceeded")],
    ["nothing", null],
  ])("@req ACCT-PLAN-13 leaves other failures alone: %s", (_label, error) => {
    expect(isGuaranteeWithdrawalPendingError(error)).toBe(false);
  });
});
