/**
 * What every desktop app's main process does the same way (REL-FAM-02): its settings and secrets, setup answers, start
 * at login, billing calls, profiles and the links that come back from the browser. No `electron` import: the app passes Electron's objects in, so tests drive it.
 */
export { openAccountStore, type AccountStore } from "./accountStore";
export { billingFailure, createBilling, type Billing, type BillingChannels, type BillingDeps } from "./billing";
export { profileText, registerProfilesIpc, type ProfilesChannels, type ProfilesIpcDeps } from "./profiles";
export { createFailRead } from "../failRead";
export { createReturnLinks, type ReturnLinks } from "./returnLinks";
export { createSetupSaver, reapplyStartAtLoginAtLaunch } from "./setupSaver";
export { createStartAtLogin } from "./startAtLogin";
