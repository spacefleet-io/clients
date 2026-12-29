import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LoginEntry, ShellLayer } from "@space/desktop-platform-contract";

/** The `gdbus` arguments of `org.freedesktop.portal.Background.RequestBackground` for start at login on or off. */
export const flatpakBackgroundRequestArgs = (entry: LoginEntry, on: boolean): string[] => [
  "call",
  "--session",
  "--dest",
  "org.freedesktop.portal.Desktop",
  "--object-path",
  "/org/freedesktop/portal/desktop",
  "--method",
  "org.freedesktop.portal.Background.RequestBackground",
  "",
  // The portal runs the command line as `flatpak run --command=<command> <app id> --hidden`.
  `{'reason': <'Start ${entry.name} when you log in'>, 'autostart': <${on}>, 'commandline': <['${entry.flatpakCommand}', '--hidden']>, 'dbus-activatable': <false>}`,
];

type ExecFile = (
  file: string,
  args: string[],
  options: { timeout: number },
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => unknown;

/**
 * Start at login inside a Flatpak (UX-SETUP-06, REL-UPD-04, REL-DIST-11). The sandbox cannot write the host's
 * `~/.config/autostart` and its `/app/...` path means nothing outside it, so the app asks the Background portal, which
 * writes (or removes) the host's entry itself. Every sandbox may call the portal; no extra permission. The runtime
 * ships `gdbus`, so no D-Bus library is bundled for this one call. The answer (a request handle, or the error) is only
 * logged: setup never waits on it.
 */
export const requestFlatpakAutostart = (
  entry: LoginEntry,
  on: boolean,
  deps: { log: (line: string) => void; fail: (line: string) => void; execFile?: ExecFile },
): void => {
  const run = deps.execFile ?? (execFile as unknown as ExecFile);
  run("gdbus", flatpakBackgroundRequestArgs(entry, on), { timeout: 10_000 }, (error, stdout, stderr) => {
    if (error) {
      deps.fail(`[login-item] background portal refused start at login=${on}: ${(stderr || error.message).trim()}`);
      return;
    }
    deps.log(`[login-item] start at login=${on} asked of the background portal ${stdout.trim()}`);
  });
};

/** Writes or removes the user's XDG autostart entry; in a Flatpak the Background portal does it. */
export const setLinuxStartAtLogin: ShellLayer["setStartAtLogin"] = (app, on, { entry, log, fail }) => {
  if (process.env.FLATPAK_ID) {
    // The sandbox's autostart dir is not the host's: the Background portal writes the host entry (REL-DIST-11).
    requestFlatpakAutostart(entry, on, { log, fail });
    return;
  }
  const autostartDir = join(process.env.XDG_CONFIG_HOME?.trim() || join(app.getPath("home"), ".config"), "autostart");
  const file = join(autostartDir, entry.linuxEntryFile);
  if (on) {
    // An AppImage runs from a temporary mount: start the AppImage file itself.
    const exec = process.env.APPIMAGE || process.execPath;
    mkdirSync(autostartDir, { recursive: true });
    writeFileSync(file, `[Desktop Entry]\nType=Application\nName=${entry.name}\nExec="${exec}" --hidden\nX-GNOME-Autostart-enabled=true\n`);
  } else {
    rmSync(file, { force: true });
  }
  log(`[login-item] start at login=${on}`);
};
