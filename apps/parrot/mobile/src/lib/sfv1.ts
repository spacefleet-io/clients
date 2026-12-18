// SFV1 media objects on the phone (PAR-FMT-01): the song chunks every Parrot app stores, sealed and opened here the way
// the computer app (`@space/media-crypto`) and the web page (`@space/web-vault/sfv1`) do, so the conversion of a song
// stored whole (`runParrotOriginalConversion`) can read the old chunks and store the new pieces from the phone.
//   object    = "SFV1" | salt(16) | nonce(12) | AES-256-GCM(u32LE length | u16LE pad length | data | pad) | tag(16)
//   master    = HKDF-SHA256(libraryKey, "sf-media-master-salt", "sf-media-master"); objectKey = HKDF(master, salt, "sf-media-v1")
// AES-GCM and HKDF run natively (react-native-quick-crypto, JSI); data goes through in 1 MiB steps straight into one
// output buffer, so sealing a song holds the song and its sealed copy, never a third object-sized copy.
import crypto from "react-native-quick-crypto";
import { Buffer } from "buffer";
import {
  SFV1_HEADER_BYTES,
  SFV1_MAGIC,
  SFV1_MASTER_INFO,
  SFV1_MASTER_SALT,
  SFV1_MAX_PADDING,
  SFV1_NONCE_BYTES,
  SFV1_OBJECT_INFO,
  SFV1_SALT_BYTES,
  SFV1_TAG_BYTES,
  sfv1PadCapBytes,
} from "@space/media-crypto/format";

/** The parts of quick-crypto's GCM objects used here; it types its Buffer as another package's (see libraryEnvelope). */
type GcmCipher = { setAAD(aad: Uint8Array): void; getAuthTag(): Uint8Array; update(data: Uint8Array): Uint8Array; final(): Uint8Array };
type GcmDecipher = { setAAD(aad: Uint8Array): void; setAuthTag(tag: Uint8Array): void; update(data: Uint8Array): Uint8Array; final(): Uint8Array };
/** quick-crypto returns a Buffer, Node (the tests) an ArrayBuffer. */
const hkdfSync = crypto.hkdfSync as unknown as (digest: string, key: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number) => ArrayBuffer | Uint8Array;

const MAGIC = new Uint8Array(Buffer.from(SFV1_MAGIC));
const OBJECT_INFO = new Uint8Array(Buffer.from(SFV1_OBJECT_INFO));
const MASTER_SALT = new Uint8Array(Buffer.from(SFV1_MASTER_SALT));
const MASTER_INFO = new Uint8Array(Buffer.from(SFV1_MASTER_INFO));
const CIPHERTEXT_OFFSET = MAGIC.byteLength + SFV1_SALT_BYTES + SFV1_NONCE_BYTES;
const STEP_BYTES = 1024 * 1024;

const hkdf = (key: Uint8Array, salt: Uint8Array, info: Uint8Array) => {
  const out = hkdfSync("sha256", key, salt, info, 32);
  return out instanceof Uint8Array ? out : new Uint8Array(out);
};

/** The media master key of the one library open on the phone, derived once. */
let master: { libraryKeyBase64: string; key: Uint8Array } | null = null;
const masterKey = (libraryKeyBase64: string) => {
  if (master?.libraryKeyBase64 === libraryKeyBase64) return master.key;
  const raw = new Uint8Array(Buffer.from(libraryKeyBase64.trim().replace(/\s+/g, ""), "base64"));
  if (raw.byteLength !== 32) throw new Error("media_key_missing");
  master = { libraryKeyBase64, key: hkdf(raw, MASTER_SALT, MASTER_INFO) };
  return master.key;
};

/** Seals `plain` with exactly `paddingLength` random bytes of padding (the tests pin the length through this). */
export const sealSfv1WithPadding = (libraryKeyBase64: string, plain: Uint8Array, paddingLength: number): Uint8Array => {
  if (!Number.isInteger(paddingLength) || paddingLength < 0 || paddingLength > SFV1_MAX_PADDING) throw new Error("media_object_padding_invalid");
  const salt = new Uint8Array(crypto.randomBytes(SFV1_SALT_BYTES));
  const nonce = new Uint8Array(crypto.randomBytes(SFV1_NONCE_BYTES));
  const header = new Uint8Array(SFV1_HEADER_BYTES);
  const view = new DataView(header.buffer);
  view.setUint32(0, plain.byteLength, true);
  view.setUint16(4, paddingLength, true);
  const tagOffset = CIPHERTEXT_OFFSET + SFV1_HEADER_BYTES + plain.byteLength + paddingLength;
  const out = new Uint8Array(tagOffset + SFV1_TAG_BYTES);
  out.set(MAGIC, 0);
  out.set(salt, MAGIC.byteLength);
  out.set(nonce, MAGIC.byteLength + SFV1_SALT_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", hkdf(masterKey(libraryKeyBase64), salt, OBJECT_INFO), nonce) as unknown as GcmCipher;
  cipher.setAAD(MAGIC);
  let at = CIPHERTEXT_OFFSET;
  const put = (bytes: Uint8Array) => {
    out.set(bytes, at);
    at += bytes.byteLength;
  };
  put(cipher.update(header));
  for (let offset = 0; offset < plain.byteLength; offset += STEP_BYTES) put(cipher.update(plain.subarray(offset, offset + STEP_BYTES)));
  if (paddingLength > 0) put(cipher.update(new Uint8Array(crypto.randomBytes(paddingLength))));
  put(cipher.final());
  if (at !== tagOffset) throw new Error("media_object_encrypt_length_mismatch");
  out.set(cipher.getAuthTag(), tagOffset);
  return out;
};

/** Seals one media object the way every upload does: random padding of 0..cap bytes (`sfv1PadCapBytes`). */
export const sealSfv1 = (libraryKeyBase64: string, plain: Uint8Array): Uint8Array => {
  const cap = sfv1PadCapBytes(plain.byteLength);
  return sealSfv1WithPadding(libraryKeyBase64, plain, cap > 0 ? crypto.randomInt(cap + 1) : 0);
};

/** Opens one media object; throws on a wrong key or a changed byte (GCM tag), as `decryptMediaObject` does. */
export const openSfv1 = (libraryKeyBase64: string, sealed: Uint8Array): Uint8Array => {
  if (sealed.byteLength < CIPHERTEXT_OFFSET + SFV1_HEADER_BYTES + SFV1_TAG_BYTES) throw new Error("media_object_too_small");
  for (let i = 0; i < MAGIC.byteLength; i += 1) if (sealed[i] !== MAGIC[i]) throw new Error("media_object_magic_invalid");
  const salt = sealed.subarray(MAGIC.byteLength, MAGIC.byteLength + SFV1_SALT_BYTES);
  const nonce = sealed.subarray(MAGIC.byteLength + SFV1_SALT_BYTES, CIPHERTEXT_OFFSET);
  const tagOffset = sealed.byteLength - SFV1_TAG_BYTES;
  const decipher = crypto.createDecipheriv("aes-256-gcm", hkdf(masterKey(libraryKeyBase64), salt, OBJECT_INFO), nonce) as unknown as GcmDecipher;
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(sealed.subarray(tagOffset));
  const out = new Uint8Array(tagOffset - CIPHERTEXT_OFFSET);
  let at = 0;
  const put = (bytes: Uint8Array) => {
    out.set(bytes, at);
    at += bytes.byteLength;
  };
  for (let offset = CIPHERTEXT_OFFSET; offset < tagOffset; offset += STEP_BYTES) put(decipher.update(sealed.subarray(offset, Math.min(offset + STEP_BYTES, tagOffset))));
  put(decipher.final());
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const length = view.getUint32(0, true);
  const padding = view.getUint16(4, true);
  if (out.byteLength < SFV1_HEADER_BYTES + length + padding) throw new Error("media_object_payload_invalid");
  return out.subarray(SFV1_HEADER_BYTES, SFV1_HEADER_BYTES + length);
};
