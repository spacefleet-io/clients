/**
 * @test-id MOBILE-SHELL-MEDIA-SEAL-001
 * @level unit
 * @req PAR-FMT-01[parrot]
 * @why The phone converts songs stored whole (2026-12-18): it opens the old chunks and seals the new pieces itself, and
 *   the computer app, the web page and every other phone must read what it stores. A port that drifts from
 *   `@space/media-crypto` stores songs no other device can play, so each direction is checked against the reference:
 *   the phone opens what the reference sealed, the reference opens what the phone sealed, at the sizes where the
 *   1 MiB steps and the padding cap change, and a wrong key or a changed byte is refused rather than read as music.
 * @covers packages/mobile-shell/src/mediaSeal.ts
 */
import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { decryptMediaObject, encryptMediaObject, sealMediaObjectWithPadding } from "@space/media-crypto";
import { SFV1_HEADER_BYTES, SFV1_NONCE_BYTES, SFV1_SALT_BYTES, SFV1_TAG_BYTES, sfv1PadCapBytes } from "@space/media-crypto/format";

vi.mock("react-native-quick-crypto", async () => ({ default: await vi.importActual("node:crypto") }));

import { openSfv1, sealSfv1, sealSfv1WithPadding } from "../src/mediaSeal";

const T = "[MOBILE-SHELL-MEDIA-SEAL-001]";
const KEY = crypto.randomBytes(32);
const KEY_B64 = KEY.toString("base64");
const OVERHEAD = 4 + SFV1_SALT_BYTES + SFV1_NONCE_BYTES + SFV1_HEADER_BYTES + SFV1_TAG_BYTES;
const MIB = 1024 * 1024;
const SIZES = [0, 1, MIB - 1, MIB, MIB + 1, 3 * MIB + 7];

describe("the phone's SFV1 port against @space/media-crypto", () => {
  it.each(SIZES)("the reference opens what the phone sealed (%i bytes)", (size) => {
    const plain = crypto.randomBytes(size);
    const sealed = sealSfv1(KEY_B64, plain);
    const padding = sealed.byteLength - OVERHEAD - size;
    console.info(T, `phone sealed ${size} bytes -> ${sealed.byteLength} (padding ${padding}, cap ${sfv1PadCapBytes(size)})`);
    expect(padding).toBeGreaterThanOrEqual(0);
    expect(padding).toBeLessThanOrEqual(sfv1PadCapBytes(size));
    expect(Buffer.from(decryptMediaObject(sealed, KEY_B64)).equals(plain)).toBe(true);
  });

  it.each(SIZES)("the phone opens what the reference sealed (%i bytes)", (size) => {
    const plain = crypto.randomBytes(size);
    const sealed = sealMediaObjectWithPadding(plain, KEY);
    console.info(T, `reference sealed ${size} bytes -> ${sealed.byteLength}`);
    expect(Buffer.from(openSfv1(KEY_B64, sealed)).equals(plain)).toBe(true);
  });

  it("agrees on the exact layout at the largest padding", () => {
    const plain = crypto.randomBytes(5000);
    const phone = sealSfv1WithPadding(KEY_B64, plain, 0xffff);
    const reference = encryptMediaObject(plain, KEY, 0xffff);
    console.info(T, `max padding: phone ${phone.byteLength}, reference ${reference.byteLength}`);
    expect(phone.byteLength).toBe(reference.byteLength);
    expect(Buffer.from(decryptMediaObject(phone, KEY_B64)).equals(plain)).toBe(true);
    expect(Buffer.from(openSfv1(KEY_B64, reference)).equals(plain)).toBe(true);
    expect(() => sealSfv1WithPadding(KEY_B64, plain, 0x10000)).toThrow("media_object_padding_invalid");
  });

  it("refuses a wrong key, a changed byte, a missing magic and a short object", () => {
    const sealed = sealSfv1(KEY_B64, crypto.randomBytes(2048));
    console.info(T, "phase: wrong key");
    expect(() => openSfv1(crypto.randomBytes(32).toString("base64"), sealed)).toThrow();
    console.info(T, "phase: one byte changed in the sound");
    const changed = new Uint8Array(sealed);
    changed[OVERHEAD] ^= 1;
    expect(() => openSfv1(KEY_B64, changed)).toThrow();
    console.info(T, "phase: magic and size");
    const noMagic = new Uint8Array(sealed);
    noMagic[0] = 0;
    expect(() => openSfv1(KEY_B64, noMagic)).toThrow("media_object_magic_invalid");
    expect(() => openSfv1(KEY_B64, sealed.subarray(0, 20))).toThrow("media_object_too_small");
    expect(() => sealSfv1("c2hvcnQ=", new Uint8Array(1))).toThrow("media_key_missing");
  });
});
