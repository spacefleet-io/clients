/**
 * @test-id SHARED-DEVICE-SESSIONS-001
 * @level unit
 * @req UX-NOTICE-05[api,badger-desktop,badger-mobile,badger-tv]
 * @req ACCT-PAIR-03[api,badger-desktop,badger-mobile,badger-tv]
 * @why Chris 2026-12-25 (chat): the bell was "constantly full of device added notifications". Every sign-in counted as
 *   a new device, so one computer signing in ten times was announced ten times.
 */
import { describe, expect, it } from "vitest";
import { newDeviceSessions, sessionDeviceKind } from "../src/deviceSessions";

const ID = "SHARED-DEVICE-SESSIONS-001";
const ids = (known: string[], sessions: Parameters<typeof newDeviceSessions>[1]) => {
  const fresh = newDeviceSessions(new Set(known), sessions).map((session) => session.id);
  console.info(`[${ID}] known=${known.join()} listed=${sessions.map((s) => s.id).join()} new=${fresh.join()}`);
  return fresh;
};

describe(`[${ID}] which sign-ins are a new device`, () => {
  it("does not announce a known device signing in again", () => {
    expect(ids(["a"], [
      { id: "a", deviceName: "Salon", deviceType: "tv" },
      { id: "b", deviceName: " Salon ", clientType: "badger-tv" },
    ])).toEqual([]);
  });

  it("does not announce another sign-in of the device in use", () => {
    expect(ids([], [
      { id: "me", current: true, deviceName: "Office", deviceType: "desktop" },
      { id: "b", deviceName: "Office", deviceType: "desktop" },
    ])).toEqual([]);
  });

  it("announces a new named device once, at its first sign-in", () => {
    expect(ids(["a"], [
      { id: "a", deviceName: "Salon", deviceType: "tv" },
      { id: "late", deviceName: "Den", deviceType: "tv", createdAt: "2026-12-02T10:00:00Z" },
      { id: "first", deviceName: "Den", deviceType: "tv", createdAt: "2026-12-01T10:00:00Z" },
    ])).toEqual(["first"]);
  });

  it("tells two kinds with one name apart", () => {
    expect(ids(["a"], [
      { id: "a", deviceName: "Chris", deviceType: "desktop" },
      { id: "b", deviceName: "Chris", deviceType: "mobile" },
    ])).toEqual(["b"]);
  });

  it("always announces a sign-in without a name: nothing says it is a device already known", () => {
    expect(ids(["a"], [
      { id: "a", clientType: "web" },
      { id: "b", clientType: "web", deviceName: "  " },
      { id: "c", clientType: "web" },
    ])).toEqual(["b", "c"]);
  });

  it("reads the kind from the client when the device did not declare one", () => {
    expect(sessionDeviceKind({ clientType: "parrot-desktop" })).toBe("desktop");
    expect(sessionDeviceKind({ clientType: "client-desktop" })).toBe("desktop");
    expect(sessionDeviceKind({ deviceType: "toaster", clientType: "e2e-seed" })).toBe("other");
  });
});
