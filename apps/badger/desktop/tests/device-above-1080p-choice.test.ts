/** The answer to "also make a 1080p version?" is kept on this computer (INGS-QUAL-06). */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDeviceSettingsStore } from "../src/main/deviceSettings";

let dir = "";
let filePath = "";
const logLines: string[] = [];
const openStore = () =>
  createDeviceSettingsStore({
    filePath,
    probeHardware: async () => ({ cpuModel: "test", cores: 8, ramGB: 16, hwEncoder: "none" }),
    forcedDefault: null,
    forcedUploadsDuringPlayback: null,
    log: (line) => logLines.push(line),
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-above-1080p-choice-"));
  filePath = join(dir, "device-settings.json");
  logLines.length = 0;
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("@req INGS-QUAL-06[badger-desktop] asks until answered, and remembers the answer after a restart", async () => {
  const store = openStore();
  expect(store.getAbove1080pChoice()).toBe("ask");
  await store.setFallbackCopy(true);
  store.setAbove1080pChoice("add");
  const reopened = openStore();
  expect(reopened.getAbove1080pChoice()).toBe("add");
  expect((await reopened.getTranscode()).fallbackCopy).toBe(true);
  // Another setting saved later keeps the answer.
  await reopened.setFallbackCopy(false);
  expect(openStore().getAbove1080pChoice()).toBe("add");
});

it("asks again when the stored answer is unreadable", () => {
  writeFileSync(filePath, JSON.stringify({ version: 1, above1080p: "maybe" }));
  expect(openStore().getAbove1080pChoice()).toBe("ask");
  expect(logLines.some((line) => line.includes("above1080p entry malformed"))).toBe(true);
});
