/**
 * REL-UPD-04 / REL-DIST-11: in the Flatpak, start at login goes through the Background portal (the sandbox cannot
 * write the host's autostart entry). The request builder and the call are the real code; only `execFile` is a
 * recorder. The same arguments were run by hand inside a sandbox on KDE Plasma (see REL-DIST-11 notes).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { linuxShell } from "../src/shell";
import { flatpakBackgroundRequestArgs, requestFlatpakAutostart } from "../src/startAtLogin";

const SUITE = "[parrot-start-at-login]";

const PARROT = { name: "Parrot", linuxEntryFile: "spaceparrot.desktop", flatpakCommand: "parrot" };

const run = (on: boolean, answer: { error?: Error; stdout?: string; stderr?: string }) => {
  const calls: { file: string; args: string[]; timeout: number }[] = [];
  const logs: string[] = [];
  const failures: string[] = [];
  requestFlatpakAutostart(PARROT, on, {
    log: (line) => logs.push(line),
    fail: (line) => failures.push(line),
    execFile: (file, args, options, callback) => {
      calls.push({ file, args, timeout: options.timeout });
      callback(answer.error ?? null, answer.stdout ?? "", answer.stderr ?? "");
    },
  });
  console.info(`${SUITE} on=${on} calls=${JSON.stringify(calls)} logs=${JSON.stringify(logs)} failures=${JSON.stringify(failures)}`);
  return { calls, logs, failures };
};

describe("@req REL-UPD-04[parrot] @req REL-DIST-11[parrot] start at login in the Flatpak", () => {
  it("asks the Background portal for autostart with the Flatpak command and --hidden", () => {
    const { calls, logs, failures } = run(true, { stdout: "(objectpath '/org/freedesktop/portal/desktop/request/1_42/t',)\n" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe("gdbus");
    expect(calls[0]!.args.slice(0, 9)).toEqual([
      "call",
      "--session",
      "--dest",
      "org.freedesktop.portal.Desktop",
      "--object-path",
      "/org/freedesktop/portal/desktop",
      "--method",
      "org.freedesktop.portal.Background.RequestBackground",
      "",
    ]);
    expect(calls[0]!.args[9]).toContain("'autostart': <true>");
    expect(calls[0]!.args[9]).toContain("'commandline': <['parrot', '--hidden']>");
    expect(logs[0]).toContain("start at login=true asked of the background portal");
    expect(failures).toEqual([]);
  });

  it("turning it off asks the portal to remove the entry", () => {
    expect(flatpakBackgroundRequestArgs(PARROT, false)[9]).toContain("'autostart': <false>");
    expect(run(false, { stdout: "(objectpath '/x',)" }).calls[0]!.args[9]).toContain("'autostart': <false>");
  });

  it("a refused or missing portal is logged and setup goes on", () => {
    const { failures, logs } = run(true, { error: new Error("exit 1"), stderr: "Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown\n" });
    expect(logs).toEqual([]);
    expect(failures).toEqual(["[login-item] background portal refused start at login=true: Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown"]);
  });
});

describe("@req UX-SETUP-06[parrot] start at login outside the Flatpak", () => {
  let home = "";
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it("writes an autostart entry that starts the AppImage file hidden, and removes it when turned off", () => {
    home = mkdtempSync(join(tmpdir(), "sf-start-at-login-"));
    vi.stubEnv("FLATPAK_ID", "");
    vi.stubEnv("XDG_CONFIG_HOME", "");
    vi.stubEnv("APPIMAGE", "/opt/apps/Parrot-1.2.3.AppImage");
    const loginItems: boolean[] = [];
    const failures: string[] = [];
    const app = { getPath: () => home, setLoginItemSettings: ({ openAtLogin }: { openAtLogin: boolean }) => loginItems.push(openAtLogin) };
    const set = (on: boolean) =>
      linuxShell.setStartAtLogin(app, on, { entry: PARROT, log: (line) => console.info(`${SUITE} ${line}`), fail: (line) => failures.push(line) });
    const file = join(home, ".config", "autostart", "spaceparrot.desktop");

    set(true);
    const entry = readFileSync(file, "utf8");
    console.info(`${SUITE} entry=${JSON.stringify(entry)}`);
    expect(entry).toContain('Exec="/opt/apps/Parrot-1.2.3.AppImage" --hidden\n');
    expect(entry).toContain("Name=Parrot\n");

    set(false);
    expect(existsSync(file)).toBe(false);
    expect(loginItems).toEqual([]);
    expect(failures).toEqual([]);
  });
});
