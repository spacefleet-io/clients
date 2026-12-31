/**
 * `base64-js` in the phone apps is the phone's native code. React Native decodes every binary WebSocket message with it,
 * so each 1 MB piece of a film, song or book held the script for about 0.1 s on its way in.
 */
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ decoded: 0, encoded: 0 }));
vi.mock("react-native-quick-base64", () => ({
  // As the native module: strict about its input, where `base64-js` is not.
  toByteArray: (text: string) => {
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(text)) throw new Error("Input is not valid base64-encoded data");
    native.decoded += 1;
    return new Uint8Array(Buffer.from(text, "base64"));
  },
  fromByteArray: (bytes: Uint8Array) => {
    native.encoded += 1;
    return Buffer.from(bytes).toString("base64");
  },
}));

import base64, { byteLength, fromByteArray, toByteArray } from "../src/nativeBase64";

const repo = resolve(__dirname, "../../..");
const nativeModule = join(repo, "packages/mobile-shell/src/nativeBase64.ts");
const require = createRequire(import.meta.url);

type Resolve = (context: { originModulePath: string }, moduleName: string, platform: string) => { type: string; filePath?: string };

describe("base64 in the phone apps", () => {
  beforeEach(() => Object.assign(native, { decoded: 0, encoded: 0 }));

  it.each(["badger", "parrot", "dodo"])("@bugfix @regression-proof %s: React Native's base64-js is the native module", (app) => {
    const config = require(join(repo, "apps", app, "mobile/metro.config.js")) as { resolver: { resolveRequest: Resolve } };
    const from = (originModulePath: string) => config.resolver.resolveRequest({ originModulePath }, "base64-js", "android").filePath;
    expect(from("/react-native/Libraries/WebSocket/WebSocket.js")).toBe(nativeModule);
    expect(from("/buffer/index.js")).toBe(nativeModule);
    // The native module itself still reaches the package, or it would import itself.
    expect(from(nativeModule)).toMatch(/base64-js\/index\.js$/);
  });

  it("converts both ways in native code, however it is imported", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const text = fromByteArray(bytes);
    expect(text).toBe(Buffer.from(bytes).toString("base64"));
    expect(toByteArray(text)).toEqual(bytes);
    expect(base64.toByteArray(base64.fromByteArray(bytes))).toEqual(bytes);
    expect(byteLength(text)).toBe(256);
    expect(native).toEqual({ decoded: 2, encoded: 2 });
  });

  it("decodes what is left of a damaged text, as base64-js does, instead of throwing", () => {
    // `buffer` pads "TWFuT" to this.
    expect([...toByteArray("TWFuT===")].slice(0, 3)).toEqual([77, 97, 110]);
    expect(native.decoded).toBe(0);
  });
});
