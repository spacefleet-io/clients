import type { LoginEntry, LoginItemApp, ShellLayer } from "@space/desktop-platform";

/**
 * Starts the app when the user logs in (UX-SETUP-06, the start-at-login step). Only a packaged app registers itself;
 * how is the platform layer's part (`getDesktopPlatform().shell`, PLAT-DESK-03).
 */
export const createStartAtLogin =
  (deps: {
    app: LoginItemApp & { readonly isPackaged: boolean };
    shell: Pick<ShellLayer, "setStartAtLogin">;
    entry: LoginEntry;
    log: (line: string) => void;
    fail: (line: string) => void;
  }) =>
  (on: boolean): void => {
    const { app, shell, entry, log, fail } = deps;
    if (!app.isPackaged) {
      log(`[login-item] start at login=${on} not applied: not a packaged app`);
      return;
    }
    shell.setStartAtLogin(app, on, { entry, log, fail });
  };
