import { createPlanClient } from "@space/desktop-shell/plan";

/** The account's plan and payments for this window (ACCT-PAY-01): every call goes through main, which holds the token. */
export const parrotPlan = createPlanClient(() => window.parrot);
