// @vitest-environment node
import { Buffer as AppBuffer } from "buffer";
import { afterEach, expect, it, vi } from "vitest";

const quickCrypto = vi.hoisted(() => ({ install: () => undefined as void }));
vi.mock("react-native-quick-crypto", () => ({ default: quickCrypto, ...quickCrypto, install: () => quickCrypto.install() }));

import { installPhoneCrypto } from "../src/phoneCrypto";

const appBuffer = globalThis.Buffer;
afterEach(() => {
  globalThis.Buffer = appBuffer;
  Reflect.deleteProperty(globalThis, "phoneSubtle");
});

// @bugfix @regression-proof #9076: the crypto package's own Buffer decoded a large library for seconds in JavaScript.
it("installs the crypto package and keeps the app's own Buffer", () => {
  globalThis.Buffer = AppBuffer;
  quickCrypto.install = () => {
    Reflect.set(globalThis, "Buffer", class SlowBuffer {});
    Reflect.set(globalThis, "phoneSubtle", "installed");
  };
  installPhoneCrypto();
  expect(globalThis.Buffer).toBe(AppBuffer);
  expect(Reflect.get(globalThis, "phoneSubtle")).toBe("installed");
});
