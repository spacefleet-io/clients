// The Opus copy of a song, made on the phone (PAR-FMT-02, PAR-UP-17): the phone's own decoders and Opus encoder, and an
// Ogg file laid out like parrot-core's `writeOggOpus`. The sound never passes through JS.
import { NativeModules } from "react-native";

/** The finished copy: a local file, and its length in samples at 48 kHz. */
export type OpusCopy = { uri: string; sizeBytes: number; samples: number };

export type OpusCopyRequest = {
  /** The song: a `file://` or, on Android, `content://` address. */
  uri: string;
  /** The `OpusTags` packet to write (parrot-core's `opusTags`), base64. */
  tagsBase64: string;
  bitrateKbps: number;
};

/** This phone has no decoder for the song, or no Opus encoder (Android 9 and older): trying again cannot help. */
export class OpusCopyUnsupportedError extends Error {
  override name = "OpusCopyUnsupportedError";
}

type NativeOpusCopy = {
  encode: (job: string, uri: string, tagsBase64: string, bitrateKbps: number) => Promise<OpusCopy>;
  cancel: (job: string) => Promise<void>;
  discard: (uri: string) => Promise<void>;
};

let jobs = 0;

/** Makes the copy, hands it to `use`, and deletes it afterwards. Songs asked for at the same time are made in turn. */
export const withOpusCopy = async <T>(request: OpusCopyRequest, signal: AbortSignal, use: (copy: OpusCopy) => Promise<T>): Promise<T> => {
  const native = NativeModules.OpusCopy as NativeOpusCopy;
  signal.throwIfAborted();
  jobs += 1;
  const job = `copy-${jobs}`;
  const cancel = () => void native.cancel(job);
  signal.addEventListener("abort", cancel);
  let copy: OpusCopy;
  try {
    copy = await native.encode(job, request.uri, request.tagsBase64, request.bitrateKbps);
  } catch (error) {
    signal.throwIfAborted();
    if ((error as { code?: string }).code === "opus_copy_unsupported") {
      throw new OpusCopyUnsupportedError((error as Error).message, { cause: error });
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
  try {
    return await use(copy);
  } finally {
    await native.discard(copy.uri);
  }
};
