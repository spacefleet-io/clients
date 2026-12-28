import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLogReportSink } from "@space/error-report/log-reports";
import { generateDeviceKeyPair } from "@space/pairing-crypto";

const keychain = vi.hoisted(() => ({
  ACCESS_CONTROL: { BIOMETRY_ANY_OR_DEVICE_PASSCODE: "BiometryAnyOrDevicePasscode" },
  ACCESSIBLE: { WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: "AccessibleWhenPasscodeSetThisDeviceOnly" },
  AUTHENTICATION_TYPE: { DEVICE_PASSCODE_OR_BIOMETRICS: "AuthenticationWithBiometricsDevicePasscode" },
  isPasscodeAuthAvailable: vi.fn(async () => true),
  getGenericPassword: vi.fn(),
  resetGenericPassword: vi.fn(async () => true),
}));
vi.mock("react-native-keychain", () => keychain);

import { approveDevice, type PairingDeps, type PairingRequestInfo } from "../src/pairing-approve";
import { requireDeviceUnlock } from "../src/pairing-approve/deviceUnlock";

const request: PairingRequestInfo = {
  requestId: "req-1",
  deviceType: "tv",
  deviceName: "Living room",
  publicKey: generateDeviceKeyPair().publicKey,
  expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  protocol: 2,
  check: { code: "067383", confirmedByQr: false },
};

/** Approves with the real phone unlock, whose OS prompt ends with `rejection`. */
const approveWithPromptEnding = async (rejection: Error) => {
  keychain.getGenericPassword.mockRejectedValueOnce(rejection);
  const approve = vi.fn();
  const deps: PairingDeps = {
    lookup: vi.fn(),
    approve,
    deny: vi.fn(),
    getLibraryKey: async () => Buffer.alloc(32, 7).toString("base64"),
    requireUnlock: requireDeviceUnlock,
    now: () => Date.now(),
    keyOpensAccount: async () => true,
    connect: vi.fn(),
    readReveal: vi.fn(),
  };
  const failure = await approveDevice(deps, "tok", request).catch((error: unknown) => error);
  expect(approve).not.toHaveBeenCalled();
  return failure;
};

// REL-LOG-06: each warning line is its own Bugsink report and alert. BADGER-MOBILE-9 and -10 (2026-12-27) were one
// user closing the phone's unlock prompt.
describe("pairing: the phone's unlock prompt and error reports", () => {
  let reported: string[] = [];
  beforeEach(() => {
    reported = [];
    setLogReportSink((level, scope, line) => void reported.push(`${level} ${scope} ${line}`));
  });
  afterEach(() => setLogReportSink(undefined));

  it("@req REL-LOG-06[badger-mobile,parrot] closing the unlock prompt sends nothing and reports nothing", async () => {
    const failure = await approveWithPromptEnding(
      Object.assign(new Error("Fingerprint operation canceled by user."), { code: "E_AUTH_CANCELED" }),
    );
    console.info("[pair-unlock-reports] phase=cancelled", JSON.stringify(reported));
    expect(failure).toMatchObject({ kind: "unlock_cancelled" });
    expect(reported).toEqual([]);
  });

  it("@req REL-LOG-06[badger-mobile,parrot] an unlock that breaks is still reported", async () => {
    const failure = await approveWithPromptEnding(
      Object.assign(new Error("Keystore operation failed"), { code: "E_INTERNAL_ERROR" }),
    );
    console.info("[pair-unlock-reports] phase=failed", JSON.stringify(reported));
    expect(failure).toMatchObject({ kind: "unlock_failed" });
    expect(reported.some((line) => line.includes("pairing.unlock"))).toBe(true);
  });
});
