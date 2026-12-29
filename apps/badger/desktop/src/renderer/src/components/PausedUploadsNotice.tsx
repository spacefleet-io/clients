/**
 * Jobs-sidebar notice explaining why an upload failed while the account's request to go back to the free plan is open
 * (ACCT-PLAN-13): the server refuses every upload until the refund. Only mounted when a job failed for that reason; the
 * failed job outlives the request, so the notice goes once the plan is kept (ACCT-PLAN-19) or refunded.
 */
import { useTranslation } from "react-i18next";
import { GUARANTEE_WITHDRAWAL_PENDING_CODE, isGuaranteeWithdrawalPendingError } from "@space/shared/guaranteeWithdrawal";
import { useAuth } from "@/auth";
import AmberNotice from "@/components/AmberNotice";

const UPLOADS_PAUSED_KEY = "lab.errors.uploadsPausedBackToFree";

/** A failed job carries the server's code somewhere in its message, or the text key the runtime maps it to. */
export const isUploadsPausedJobError = (error: string | null | undefined): boolean =>
  typeof error === "string" && (isGuaranteeWithdrawalPendingError(error) || error.includes(UPLOADS_PAUSED_KEY));

export default function PausedUploadsNotice() {
  const { t } = useTranslation();
  const { user } = useAuth();
  if (user?.uploadBlock !== GUARANTEE_WITHDRAWAL_PENDING_CODE) return null;
  return <AmberNotice testId="paused-uploads-notice">{t(UPLOADS_PAUSED_KEY)}</AmberNotice>;
}
