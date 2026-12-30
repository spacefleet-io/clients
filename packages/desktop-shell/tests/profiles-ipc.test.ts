/**
 * @test-id DESKTOP-SHELL-PROFILES-IPC-001
 * @level unit (the SpaceFleet API is the only fake)
 * @req REL-LOG-06[parrot]
 * @bugfix @regression-proof Parrot 0.1.187, 2026-12-29: a computer without network logged "[profiles] list failed:
 *   fetch failed" as an error. The window still gets `offline`; only a server that answered is reported.
 */
import { expect, it, vi } from "vitest";
import { ApiError, listProfiles } from "@space/shared/api";
import { registerProfilesIpc } from "../src/app-main";

vi.mock("@space/shared/api", async (original) => ({
  ...(await original<typeof import("@space/shared/api")>()),
  listProfiles: vi.fn(),
}));

it("answers offline without a report when the server was not reached, and reports a refusal", async () => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const log = vi.fn();
  const fail = vi.fn();
  const channels = { listProfiles: "list", createProfile: "create", updateProfile: "update", deleteProfile: "delete" };
  registerProfilesIpc({ handle: (channel, listener) => void handlers.set(channel, listener) }, channels, { token: () => "t1", onDeleted: () => undefined, log, fail });
  const list = () => handlers.get("list")!({});

  vi.mocked(listProfiles).mockRejectedValueOnce(new TypeError("fetch failed"));
  expect(await list()).toEqual({ ok: false, offline: true });
  expect(log).toHaveBeenCalledWith("[profiles] list failed (server not reached): fetch failed");
  expect(fail).not.toHaveBeenCalled();

  vi.mocked(listProfiles).mockRejectedValueOnce(new ApiError(503, { error: "unavailable" }));
  expect(await list()).toEqual({ ok: false, status: 503, code: "unavailable" });
  expect(fail).toHaveBeenCalledWith("[profiles] list refused: 503 unavailable");
});
