/**
 * @test-id error-report-electron-renderer
 * @level unit
 *
 * The Electron window adapter plugs the log line sink in while reporting is on and unplugs it when it stops.
 */
import { describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  captureMessage: vi.fn(),
  captureException: vi.fn(),
  getClient: () => ({ close: async () => true }),
}));

vi.mock("@sentry/electron/renderer", () => sdk);

import { createElectronRendererReporting } from "../src/electronRenderer";
import { reportLogLine } from "../src/logReports";

describe("electron renderer reporting", () => {
  // @req REL-LOG-06[badger-desktop]
  it("@req REL-LOG-06[badger-desktop] reports the window's warning lines only while reporting is on", async () => {
    (globalThis as { window?: unknown }).window = globalThis;
    const reporting = createElectronRendererReporting({ release: "1.0.0", app: "badger" });
    await reporting.setEnabled(true);
    reportLogLine("warn", "player", "subtitle track missing");
    await reporting.setEnabled(false);
    reportLogLine("warn", "player", "while off");
    console.info("[electron-renderer-test] messages =", JSON.stringify(sdk.captureMessage.mock.calls));
    expect(sdk.captureMessage.mock.calls).toEqual([
      ["[player] subtitle track missing", { level: "warning", fingerprint: ["player", "subtitle track missing"] }],
    ]);
  });
});
