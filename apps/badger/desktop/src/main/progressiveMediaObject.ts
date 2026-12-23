import {
  HEADER_BYTES,
  MAGIC,
  NONCE_BYTES,
  SALT_BYTES,
  decryptMediaObject,
  deriveObjectKey,
  isEncryptedPayload,
  readKeyFromEnv,
} from "./mediaCrypto";
import { openAesGcmStreamOffThread, type AesGcmStream } from "./mediaDecryptPool";

/** The gateway's first frame. A smaller object is fetched and decrypted whole: nothing is gained by streaming it. */
export const PROGRESSIVE_START_BYTES = 512 * 1024;
const SEALED_PREFIX_BYTES = MAGIC.length + SALT_BYTES + NONCE_BYTES;

export type MediaObjectResult = { payload: Buffer; encrypted: boolean; rawBytes: number };

type Signal = { promise: Promise<void>; fire: () => void };

// Executor form: the tsconfig lib predates Promise.withResolvers (es2024).
const createSignal = (): Signal => {
  let fire = () => {};
  const promise = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { promise, fire };
};

/**
 * One media object being downloaded: sealed bytes go in through `push`, decrypted bytes can be read while the
 * download runs (PLAY-ABR-05), so mpv does not wait for a whole 7-11 MB segment before its first byte.
 *
 * One GCM tag covers the whole object, so bytes read early are not verified yet. A reader therefore never gets the
 * last byte of its range before the tag is checked: a tampered object always ends as a cut response. `finish`
 * returns only a verified payload, the only one that may be cached.
 */
export class ProgressiveMediaObject {
  /** Resolves with the decrypted size once bytes can be read early. Never resolves for an object handled whole. */
  readonly sized: Promise<number>;
  private resolveSized: (size: number) => void = () => {};
  private mode: "buffering" | "whole" | "stream" = "buffering";
  private chunks: Buffer[] = [];
  private chunkBytes = 0;

  private stream: AesGcmStream | null = null;
  /** Sealed bytes already handed to the cipher: a retry restarts at byte 0 and skips them. */
  private consumed = 0;
  private skip = 0;
  private header = Buffer.alloc(0);
  private size: number | null = null;
  private paddingBytes = 0;
  private decryptedBytes = 0;
  private parts: Buffer[] = [];
  private readable = 0;

  private payload: Buffer | null = null;
  private failure: Error | null = null;
  private changed = createSignal();

  constructor() {
    this.sized = new Promise((resolve) => {
      this.resolveSized = resolve;
    });
  }

  get failed() {
    return this.failure !== null;
  }

  /** A download attempt starts at byte 0. */
  restart() {
    if (this.mode === "stream") {
      this.skip = this.consumed;
      return;
    }
    this.mode = "buffering";
    this.chunks = [];
    this.chunkBytes = 0;
  }

  /** An object already complete on this device: decrypted whole. Takes ownership of `sealed`. */
  pushWhole(sealed: Buffer) {
    this.mode = "whole";
    this.chunks = [sealed];
    this.chunkBytes = sealed.length;
  }

  /** Takes ownership of `chunk`. */
  async push(chunk: Buffer): Promise<void> {
    if (this.failure) throw this.failure;
    if (this.mode === "stream") {
      const skipped = Math.min(this.skip, chunk.length);
      this.skip -= skipped;
      if (skipped < chunk.length) await this.decrypt(chunk.subarray(skipped));
      return;
    }
    this.chunks.push(chunk);
    this.chunkBytes += chunk.length;
    if (this.mode === "whole" || this.chunkBytes < PROGRESSIVE_START_BYTES) return;
    const masterKey = readKeyFromEnv();
    const head = Buffer.concat(this.chunks, this.chunkBytes);
    if (!masterKey || !isEncryptedPayload(head)) {
      this.mode = "whole";
      return;
    }
    this.chunks = [];
    this.mode = "stream";
    this.consumed = SEALED_PREFIX_BYTES;
    this.stream = openAesGcmStreamOffThread({
      key: deriveObjectKey(masterKey, head.subarray(MAGIC.length, MAGIC.length + SALT_BYTES)),
      nonce: head.subarray(MAGIC.length + SALT_BYTES, SEALED_PREFIX_BYTES),
      aad: MAGIC,
    });
    await this.decrypt(head.subarray(SEALED_PREFIX_BYTES));
  }

  /** The download is complete: verifies the object and returns it whole. */
  async finish(): Promise<MediaObjectResult> {
    if (this.failure) throw this.failure;
    if (!this.stream) {
      const raw = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks, this.chunkBytes);
      this.chunks = [];
      // Read before decrypt: decryptMediaObject may transfer `raw` to its worker.
      const rawBytes = raw.length;
      const { plaintext, wasEncrypted } = await decryptMediaObject(raw);
      return { payload: plaintext, encrypted: wasEncrypted, rawBytes };
    }
    this.accept(await this.stream.final());
    this.stream = null;
    if (this.size === null) throw new Error("media_payload_invalid");
    if (HEADER_BYTES + this.size + this.paddingBytes > this.decryptedBytes) throw new Error("media_payload_truncated");
    this.payload = Buffer.concat(this.parts, this.readable);
    this.parts = [];
    this.notify();
    return { payload: this.payload, encrypted: true, rawBytes: this.consumed };
  }

  /** The fetch is over without a verified object: readers stop with `error`. */
  fail(error: Error) {
    if (this.failure || this.payload) return;
    this.failure = error;
    this.stream?.abort();
    this.stream = null;
    this.chunks = [];
    this.parts = [];
    this.notify();
  }

  /** Decrypted bytes `start..end` (inclusive) as they arrive. Ends early, without error, once `closed` resolves. */
  async *read(start: number, end: number, closed: Promise<void>): AsyncGenerator<Buffer> {
    let position = start;
    let isClosed = false;
    const onClosed = closed.then(() => {
      isClosed = true;
    });
    while (position <= end && !isClosed) {
      if (this.failure) throw this.failure;
      const changed = this.changed.promise;
      const next = this.slice(position, this.payload ? end + 1 : Math.min(this.readable, end));
      if (next) {
        position += next.length;
        yield next;
      } else {
        await Promise.race([changed, onClosed]);
      }
    }
  }

  private slice(from: number, to: number): Buffer | null {
    if (from >= to) return null;
    if (this.payload) return this.payload.subarray(from, to);
    let offset = 0;
    for (const part of this.parts) {
      if (from < offset + part.length) return part.subarray(from - offset, to - offset);
      offset += part.length;
    }
    return null;
  }

  private async decrypt(sealed: Buffer) {
    if (!this.stream) throw new Error("media_payload_invalid");
    this.consumed += sealed.length;
    try {
      this.accept(await this.stream.update(sealed));
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  private accept(decrypted: Buffer) {
    if (this.failure) throw this.failure;
    this.decryptedBytes += decrypted.length;
    let data = decrypted;
    if (this.size === null) {
      const joined = Buffer.concat([this.header, decrypted]);
      if (joined.length < HEADER_BYTES) {
        this.header = joined;
        return;
      }
      this.size = joined.readUInt32LE(0);
      this.paddingBytes = joined.readUInt16LE(4);
      data = joined.subarray(HEADER_BYTES);
    }
    // What follows the original length is padding.
    data = data.subarray(0, this.size - this.readable);
    if (data.length === 0) return;
    this.parts.push(data);
    this.readable += data.length;
    this.resolveSized(this.size);
    this.notify();
  }

  private notify() {
    const { fire } = this.changed;
    this.changed = createSignal();
    fire();
  }
}
