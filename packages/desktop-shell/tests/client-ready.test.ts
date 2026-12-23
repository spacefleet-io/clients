import { describe, expect, it } from "vitest";
import { resolveClientReadyStatus } from "../src/guards";

describe("client-ready status resolver", () => {
  it.each([
    { input: { hasUser: false, keyAcknowledged: null, isKeyError: false }, status: "needs_login" },
    { input: { hasUser: false, keyAcknowledged: true, isKeyError: true }, status: "needs_login" },
    { input: { hasUser: true, keyAcknowledged: null, isKeyError: false }, status: "checking" },
    { input: { hasUser: true, keyAcknowledged: false, isKeyError: false }, status: "needs_key" },
    { input: { hasUser: true, keyAcknowledged: true, isKeyError: true }, status: "needs_key" },
    { input: { hasUser: true, keyAcknowledged: true, isKeyError: false }, status: "ready" },
  ])("$input gives $status", ({ input, status }) => {
    expect(resolveClientReadyStatus(input)).toBe(status);
  });
});
