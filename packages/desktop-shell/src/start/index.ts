/**
 * The desktop apps' start screens (ACCT-SIGNIN-04, ACCT-AUTH-10, UX-SETUP-06, UX-SETUP-10), one version for every app
 * (REL-FAM-02, REL-FAM-03). An app describes itself with a `StartApp` and adds `startStrings` to its own words.
 */
export { default as SignIn } from "./SignIn";
export { default as Setup } from "./Setup";
export { useSignOutWithKeyCheck } from "./SignOutKeyCheck";
export { pickLanguage } from "./accountLanguage";
export { ProfileSetupOverlays, createDesktopProfileStore, desktopLibraryMoves, profilesLog, useDesktopProfileStore } from "./profiles";
export type { StartApp } from "./app";
