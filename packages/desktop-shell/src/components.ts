export type DesktopShellComponentBoundary = {
  id: string;
  description: string;
};

export const desktopShellComponents: DesktopShellComponentBoundary[] = [
  { id: "AccountStorageCard", description: "Shared storage usage display with per-app breakdown and upgrade CTA." },
  { id: "AuthCardLayout", description: "Shared card layout and visual skeleton for auth screens." },
  { id: "ApiHostSettingsButton", description: "Shared host settings trigger and dialog surface." },
  { id: "DesktopStartupPage", description: "Shared startup screen page shell for auth and onboarding flows." },
  { id: "DesktopStartupControls", description: "Shared top-right startup controls dock for language and host settings." },
  { id: "DesktopStartupCard", description: "Shared startup card shell for auth, verification, and library-key flows." },
  { id: "DesktopAuthForm", description: "Shared auth-form field, button, and prompt chrome for desktop apps." },
  { id: "DesktopAppTopNav", description: "Shared desktop app top-nav shell with brand, nav, and action slots." },
  { id: "DesktopStatusChip", description: "Shared top-bar status chip for a lasting account state: unpaid, over storage (UX-NOTICE-08)." },
  { id: "StorageUpgradeWindow", description: "Shared upgrade window for an import that needs more room, payment included (INGS-QUOTA-01, PAR-QUOTA-01)." },
  { id: "PlanCards", description: "Shared plans page: usage, period switch and the five plan cards (ACCT-PAY-16, ACCT-PLAN-04)." },
  { id: "AutoPlanCard", description: "Shared switch of the automatic plan under the plan cards (ACCT-SCALE-01, ACCT-SCALE-03)." },
  { id: "AutoPlanOfferWindow", description: "Shared one-time offer of the automatic plan once an import on a paid plan runs (ACCT-SCALE-02)." },
  { id: "PlanMoveDialog", description: "Shared short confirmation of a plan change that costs nothing today (ACCT-PLAN-07, ACCT-PLAN-12)." },
  { id: "PlanProfileDialog", description: "Shared choice of the one profile that stays when going back to Free (ACCT-PROF-01)." },
  { id: "DesktopUnpaidSetupStep", description: "Shared setup step shown in place of the library creation for an unpaid account (ACCT-UNPAID-06)." },
  { id: "useDesktopCheckoutConsent", description: "Shared two boxes ticked before any payment, with the state that keeps the paid button closed (WEB-LEGAL-18)." },
  { id: "DesktopKeyLoadFailedStep", description: "Shared key step shown in place of \"Loading key…\" when the library meta read failed, with Retry (UX-KEY-02)." },
  { id: "DesktopKeyLoadFailedRetry", description: "Shared Retry row of the failed key load, for a setup card that already shows its title and sentence (UX-KEY-02)." },
  { id: "DesktopTopNav", description: "Shared desktop top navigation frame that measures its fit: labels, icons, or the burger (UX-TOP-04)." },
  { id: "DesktopTopNavMenu", description: "Shared burger and right-side sheet holding the whole bar once only the menu fits (UX-TOP-04)." },
  { id: "DesktopTopNavMenuButton", description: "Shared burger of the narrow top bar." },
  { id: "DesktopTopNavActions", description: "Shared top-nav icon and text action shells." },
  { id: "DesktopTopNavStyles", description: "Shared top-nav spacing and typography helpers." },
  { id: "DesktopNotificationTray", description: "Shared right-side notifications tray shell for desktop apps." },
  { id: "NoticeBell", description: "Shared top-bar bell with the unread count and the notice history tray (UX-NOTICE-04, UX-NOTICE-12)." },
  { id: "DesktopJobsSheet", description: "Shared top-bar Jobs item (flask) and its right-side jobs panel, with filter chips and empty state." },
  { id: "DesktopJobCard", description: "Shared job cards inside the Jobs panel and a title's Jobs tab: group card, job rows, status pill, X/bin, progress, loading skeleton, background line (UX-JOBS-02)." },
  { id: "AnimatedDismissRow", description: "Shared list-row wrapper that animates removal with collapse + slide + fade so neighbours glide up smoothly." },
  { id: "DesktopWelcomeHero", description: "Shared widescreen empty-state welcome hero for desktop apps." },
  { id: "SyncBadgeSurface", description: "Shared sync health/status indicator shell." },
  { id: "NoticeSurface", description: "Shared notice banner for neutral/info/error states." },
  { id: "EmptyStateText", description: "Shared empty-state copy surface." },
  { id: "ShellErrorCard", description: "Shared shell-level error card surface with actions." },
  { id: "SignOutKeyCheck", description: "Shared saved-library-key question before the user's own Sign out (ACCT-DEV-03)." },
  { id: "PairWithPhone", description: "Shared 'Sign in with another device' screen: QR code, short code, countdown (ACCT-PAIR-01/05)." },
  { id: "SameDeviceSignIn", description: "Shared 'Continue with your Badger/Parrot account' card above the sign-in, signed in by the sister app on this computer (ACCT-PAIR-07)." },
  { id: "DesktopPasswordReset", description: "Shared 'Forgot password?' link under the sign-in form and its reset dialog (ACCT-AUTH-05, ACCT-SIGNIN-05)." },
  { id: "ChoiceList", description: "Shared scrollable single-choice list with keyboard navigation (setup language picker)." },
  { id: "DesktopSettingsShell", description: "Shared Settings page: grouped, filterable category rail on the left and the open category on the right (UX-SET-01)." },
  { id: "CreditsPanel", description: "Shared Settings > About credits: outside data sources with their required logos and notices, from the metadata service's /credits (META-SRC-09)." },
  { id: "OpenSourceNotice", description: "Shared first line of each app's credits place: the GPL-3.0 notice and the link to the public source code (UX-SET-03)." },
  { id: "ErrorReportsLink", description: "Shared 'What's in a report?' link to the privacy policy's error-reports part (REL-LOG-06)." },
];

export {
  AccountStorageCard,
  type AccountStorageCardData,
  type RecomputeStrings,
  type RecomputeDryRunResult,
  type RecomputeRunResult,
} from "./components/account-storage-card";
export { AuthCardLayout } from "./components/auth-card-layout";
export { DesktopAppTopNav } from "./components/desktop-app-top-nav";
export { DesktopStartupControls } from "./components/desktop-startup-controls";
export { DesktopStartupCard } from "./components/desktop-startup-card";
export { DesktopStartupPage } from "./components/desktop-startup-page";
export { useDesktopCheckoutConsent, type DesktopCheckoutConsent } from "./components/desktop-checkout-consent";
export {
  StorageUpgradeWindow,
  type StorageUpgradeChoice,
  type StorageUpgradeItem,
  type StorageUpgradeWindowProps,
} from "./components/storage-upgrade-window";
export { PlanCards, yearlySavingText, type PlanCardsProps } from "./components/plan-cards";
export { AutoPlanCard, type AutoPlanCardProps } from "./components/auto-plan-card";
export {
  AutoPlanOfferWindow,
  type AutoPlanOfferUsage,
  type AutoPlanOfferWindowProps,
} from "./components/auto-plan-offer-window";
export { planBookingText } from "./components/plan-booking-text";
export { PlanMoveDialog, type PlanMoveDialogProps } from "./components/plan-move-dialog";
export { PlanProfileDialog, type PlanProfileDialogProps } from "./components/plan-profile-dialog";
export { opensPaymentWindow, planMoveStartsAt, type PlanPick } from "./planPick";
export type { StorageUpgradeKind } from "./components/storage-upgrade-strings";
export { DesktopUnpaidSetupStep } from "./components/desktop-unpaid-setup-step";
export { DesktopKeyLoadFailedRetry, DesktopKeyLoadFailedStep } from "./components/desktop-key-load-failed-step";
export { DesktopStatusChip } from "./components/desktop-status-chip";
export {
  DesktopAuthPrimaryButton,
  DesktopAuthPrompt,
  desktopAuthInputClassName,
  desktopAuthPromptActionClassName,
  desktopAuthSignupButtonClassName,
  desktopAuthSignupAccentTextClassName,
} from "./components/desktop-auth-form";
export {
  DesktopTopNavFrame,
  DesktopTopNavLabel,
  useDesktopTopNavFit,
  type DesktopTopNavFit,
} from "./components/desktop-top-nav-frame";
export { DesktopTopNavMenuButton } from "./components/desktop-top-nav-menu-button";
export {
  DesktopTopNavMenu,
  type DesktopTopNavMenuEntry,
  type DesktopTopNavMenuProps,
} from "./components/desktop-top-nav-menu";
export { DesktopTopNavIconAction, DesktopTopNavTextAction } from "./components/desktop-top-nav-actions";
export {
  desktopTopNavActiveIconClassName,
  desktopTopNavDisabledClassName,
  desktopTopNavIconActionClassName,
  desktopTopNavItemBaseClassName,
  desktopTopNavItemClassName,
  desktopTopNavTextActionBaseClassName,
  desktopTopNavTone,
} from "./components/desktop-top-nav-styles";
export { DesktopNotificationTray } from "./components/desktop-notification-tray";
export {
  DesktopJobsSheet,
  DesktopJobsFilterBar,
  DesktopJobsEmpty,
  DESKTOP_JOB_FILTERS,
  type DesktopJobFilter,
} from "./components/desktop-jobs-panel";
export {
  DesktopCompletedJobRow,
  DesktopFailedJobDetail,
  DesktopJobActionButton,
  DesktopJobBucketHeader,
  DesktopJobGroupCard,
  DesktopJobFailureGroups,
  DesktopJobProgress,
  DesktopJobRow,
  DesktopJobStatusPill,
  DesktopJobsBackgroundLine,
  DesktopJobsLoadingSkeleton,
  DesktopJobsTabEmpty,
  type DesktopJobFailureGroup,
  type DesktopJobTone,
} from "./components/desktop-job-card";
export { NotificationTrayContent, type NotificationTrayContentProps } from "./components/desktop-notification-tray-content";
export { NoticeBell, type NoticeBellProps } from "./components/notice-bell";
export {
  AnimatedDismissRow,
  useStaggeredDismiss,
  DISMISS_ANIMATION_MS,
} from "./components/animated-dismiss-row";
export { DesktopWelcomeHero } from "./components/desktop-welcome-hero";
export { SyncBannerSurface } from "./components/sync-banner-surface";
export { NoticeSurface, noticeSurfaceToneClass } from "./components/notice-surface";
export { EmptyStateText } from "./components/empty-state-text";
export { ShellErrorCard, shellErrorCardClassName } from "./components/shell-error-card";
export {
  ApiHostSettingsButton,
  formatActiveApiHostLabel,
  formatHostBadgeLabel,
} from "./components/api-host-settings-button";
export { PairDeviceDialog, type PairDeviceActions } from "./components/pair-device-dialog";
export {
  pairDeviceStrings,
  pairDeviceText,
  type PairDeviceKind,
  type PairDeviceStringKey,
} from "./components/pair-device-strings";
export {
  KeyChangeDialog,
  KeyChangeResealPanel,
  type KeyChangeDialogFile,
  type KeyChangeDialogPhase,
  type KeyChangeDialogProgress,
  type KeyChangeDialogProps,
  type KeyChangeDialogView,
} from "./components/key-change-dialog";
export { default as PairWithPhone, PAIRING_POLL_INTERVAL_MS, type PairWithPhoneActions } from "./components/pair-with-phone";
export { pairWithPhoneStrings, pairWithPhoneText, type PairWithPhoneStringKey } from "./components/pair-with-phone-strings";
export { SameDeviceSignIn, type SameDeviceSignInProps } from "./components/same-device-sign-in-card";
export { sameDeviceSignInStrings, sameDeviceSignInText, type SameDeviceSignInStringKey } from "./components/same-device-sign-in-strings";
export { DesktopForgotPasswordLink, DesktopPasswordResetDialog } from "./components/desktop-password-reset";
export { passwordResetStrings, passwordResetText, type PasswordResetStringKey } from "./components/password-reset-strings";
export { DesktopFeedbackDialog, type DesktopFeedbackDialogProps, type DesktopFeedbackInput } from "./components/desktop-feedback";
export { desktopFeedbackStrings, type DesktopFeedbackStringKey } from "./components/desktop-feedback-strings";
export {
  LIBRARY_KEY_STEP_FIT,
  LibraryKeyStep,
  type LibraryKeyStepPairing,
  type LibraryKeyStepProps,
  type LibraryKeyTyped,
} from "./components/library-key-step";
export { libraryKeyEraseOutcomeOf, type LibraryKeyEraseOutcome } from "./libraryKeyErase";
export { libraryKeyStepText, type LibraryKeyStepStringKey } from "./components/library-key-step-strings";
export { ChoiceList, type ChoiceListOption } from "./components/choice-list";
export { CHOICE_TONE_CLASS, ERROR_REPORTS_TONES, type ChoiceTone } from "./components/choice-tone";
export {
  DesktopSettingsShell,
  type DesktopSettingsGroup,
  type DesktopSettingsSection,
} from "./components/desktop-settings-shell";
export { CreditsPanel } from "./components/credits-panel";
export { OpenSourceNotice } from "./components/open-source-notice";
export { ErrorReportsLink } from "./components/error-reports-link";
