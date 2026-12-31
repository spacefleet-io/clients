/**
 * `Buffer.from(text, "base64")` in the phone apps is the phone's native code. The `buffer` package decoded a whole
 * library file in the script, and the app answered no touch meanwhile.
 */
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ decoded: 0 }));
vi.mock("react-native-quick-base64", () => ({
  toByteArray: (text: string) => {
    if (text.length % 4 || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(text)) throw new Error("Input is not valid base64-encoded data");
    native.decoded += 1;
    return Uint8Array.from(globalThis.Buffer.from(text, "base64"));
  },
}));

import { Buffer as PhoneBuffer } from "../src/nativeBuffer";

const repo = resolve(__dirname, "../../..");
const nativeModule = join(repo, "packages/mobile-shell/src/nativeBuffer.ts");
const require = createRequire(import.meta.url);

type Resolve = (context: { originModulePath: string }, moduleName: string, platform: string) => { type: string; filePath?: string };

describe("Buffer in the phone apps", () => {
  beforeEach(() => Object.assign(native, { decoded: 0 }));

  it.each(["badger", "parrot", "dodo"])("@bugfix @regression-proof %s: buffer is the native module", (app) => {
    const config = require(join(repo, "apps", app, "mobile/metro.config.js")) as { resolver: { resolveRequest: Resolve } };
    expect(config.resolver.resolveRequest({ originModulePath: "/app/src/lib/library.ts" }, "buffer", "android").filePath).toBe(nativeModule);
  });

  it("@bugfix @regression-proof decodes base64 once, in native code, into a real Buffer", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const decoded = PhoneBuffer.from(globalThis.Buffer.from(bytes).toString("base64"), "base64");
    expect(native.decoded).toBe(1);
    expect(PhoneBuffer.isBuffer(decoded)).toBe(true);
    expect([...decoded]).toEqual([...bytes]);
    expect(decoded.toString("hex")).toBe(globalThis.Buffer.from(bytes).toString("hex"));
  });

  it.each([
    ["no padding", "TWFuT"],
    ["a line break", "TWFu\nTWFu"],
    ["nothing", ""],
  ])("still decodes a text with %s as buffer does", (_name, text) => {
    expect([...PhoneBuffer.from(text, "base64")]).toEqual([...globalThis.Buffer.from(text, "base64")]);
  });

  it("leaves every other use alone", () => {
    expect([...PhoneBuffer.from("é", "utf8")]).toEqual([0xc3, 0xa9]);
    expect([...PhoneBuffer.from("ff00", "hex")]).toEqual([255, 0]);
    expect([...PhoneBuffer.from(new Uint8Array([1, 2, 3]).buffer, 1, 2)]).toEqual([2, 3]);
    expect(native.decoded).toBe(0);
  });
});
