import type { DesktopSetupState } from "../start/state";

/** Saves setup answers; the error-reports answer is stored and applied through the shared controller. */
export const createSetupSaver = (deps: {
  store: { readonly setup: DesktopSetupState; updateSetup(patch: Partial<DesktopSetupState>): Promise<void> };
  /** `createDesktopErrorReports` of `@space/error-report/desktop-main-reports` (REL-LOG-06). */
  errorReports: { setDecision(decision: "on" | "off"): Promise<unknown> };
  applyStartAtLogin: (on: boolean) => void;
  log: (line: string) => void;
  fail: (line: string) => void;
}) => async (patch: Partial<DesktopSetupState>): Promise<void> => {
  const { store } = deps;
  const before = store.setup;
  await store.updateSetup(patch);
  deps.log(`[setup] saved ${Object.keys(patch).join(", ")} (step ${store.setup.step}, done=${store.setup.done})`);
  if (patch.startAtLogin !== undefined && (patch.done || patch.startAtLogin !== before.startAtLogin)) {
    try {
      deps.applyStartAtLogin(patch.startAtLogin);
    } catch (error) {
      deps.fail(`[login-item] could not apply: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (patch.errorReports !== undefined && (patch.done || patch.errorReports !== before.errorReports)) {
    try {
      await deps.errorReports.setDecision(patch.errorReports ? "on" : "off");
    } catch (error) {
      // Setup goes on: reporting stays as it was.
      deps.fail(`[error-report] could not store the setup answer: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
};

/**
 * Writes the Linux start-at-login entry again at launch (REL-UPD-04): an AppImage update moves the app to a
 * new file name, so the entry written by an older version would point at a file that no longer exists.
 */
export const reapplyStartAtLoginAtLaunch = (deps: {
  platform: NodeJS.Platform;
  setup: Pick<DesktopSetupState, "done" | "startAtLogin">;
  applyStartAtLogin: (on: boolean) => void;
  fail: (line: string) => void;
}): boolean => {
  if (deps.platform !== "linux" || !deps.setup.done || !deps.setup.startAtLogin) return false;
  try {
    deps.applyStartAtLogin(true);
  } catch (error) {
    deps.fail(`[login-item] could not rewrite at launch: ${error instanceof Error ? error.message : String(error)}`);
  }
  return true;
};
