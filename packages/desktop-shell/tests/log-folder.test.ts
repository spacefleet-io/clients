/**
 * @test-id DESKTOP-SHELL-LOG-FOLDER-001
 * @level unit
 * @req UX-SUP-08[badger-desktop,parrot]
 * @why Chris 2026-12-17 (chat, local log file): Settings > Help & feedback opens the folder holding the desktop app's
 *   log files; main creates it when missing and says why when the system could not open it, never throws to the window.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerLogFolderIpc, type LogFolderOpenResult } from "../src/logFolder";

const fakeIpc = () => {
  const handlers = new Map<string, () => Promise<LogFolderOpenResult>>();
  return { handlers, handle: (channel: string, listener: () => Promise<LogFolderOpenResult>) => void handlers.set(channel, listener) };
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const tmpLogs = () => {
  const root = mkdtempSync(join(tmpdir(), "sf-log-folder-"));
  roots.push(root);
  return join(root, "nested", "logs");
};

describe("registerLogFolderIpc", () => {
  it("@req UX-SUP-08 creates a missing logs folder, opens it and answers its path", async () => {
    const ipc = fakeIpc();
    const dir = tmpLogs();
    const openPath = vi.fn(async () => "");
    const lines: string[] = [];
    registerLogFolderIpc(ipc, "test-open", { dir, openPath, log: (line) => lines.push(line) });
    const result = await ipc.handlers.get("test-open")!();
    console.info(`[log-folder] result=${JSON.stringify(result)} lines=${JSON.stringify(lines)}`);
    expect(result).toEqual({ ok: true, path: dir });
    expect(existsSync(dir)).toBe(true);
    expect(openPath).toHaveBeenCalledWith(dir);
    expect(lines.some((line) => line.includes("opened"))).toBe(true);
  });

  it("@req UX-SUP-08 answers the system's reason when it cannot open the folder", async () => {
    const ipc = fakeIpc();
    const dir = tmpLogs();
    const lines: string[] = [];
    const { open } = registerLogFolderIpc(ipc, "c", { dir, openPath: async () => "No application", log: (l) => lines.push(l) });
    expect(await open()).toEqual({ ok: false, path: dir, error: "No application" });
    expect(lines.at(-1)).toContain("No application");
  });

  it("@req UX-SUP-08 answers an error instead of throwing when the folder cannot be made or opened", async () => {
    const ipc = fakeIpc();
    const lines: string[] = [];
    const { open } = registerLogFolderIpc(ipc, "c", {
      dir: "/nowhere/logs",
      openPath: vi.fn(async () => ""),
      makeDir: async () => {
        throw new Error("EACCES: permission denied");
      },
      log: (l) => lines.push(l),
    });
    const result = await open();
    console.info(`[log-folder] failing mkdir result=${JSON.stringify(result)}`);
    expect(result).toEqual({ ok: false, path: "/nowhere/logs", error: "EACCES: permission denied" });
    const throwing = registerLogFolderIpc(fakeIpc(), "c", {
      dir: tmpLogs(),
      openPath: async () => {
        throw new Error("shell gone");
      },
      log: () => {},
    });
    expect(await throwing.open()).toMatchObject({ ok: false, error: "shell gone" });
  });
});
