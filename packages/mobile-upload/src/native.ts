import { NativeEventEmitter, NativeModules } from "react-native";
import type { UploadFile, UploadStore } from "./queue";

/** A file the user picked or another app shared. `relativePath` starts at the picked folder's name, or is just the name. */
export type PickedFile = UploadFile & { relativePath: string };

/** Nothing picked or shared: Android's bridge answers null, iOS's undefined. */
type NativeFiles = Promise<PickedFile[] | null | undefined>;

type SpaceUploadNative = {
  pickFiles: (mimeTypes: string[]) => NativeFiles;
  pickFolder: () => NativeFiles;
  takeSharedFiles: () => NativeFiles;
  releaseFile: (uri: string) => Promise<null>;
  releaseUnusedFiles: (neededUris: string[]) => Promise<null>;
  readRange: (uri: string, offset: number, length: number) => Promise<string>;
  hashFile: (uri: string) => Promise<string>;
  sealRange: (uri: string, offset: number, length: number, maxPadding: number, libraryKeyBase64: string) => Promise<{ handle: string; size: number }>;
  readSealed: (handle: string, offset: number, length: number) => Promise<string>;
  freeSealed: (handle: string) => void;
  buildUploadFrame: (handle: string, offset: number, length: number, uploadId: string, seq: number) => Promise<{ blobId: string; size: number }>;
  deflateRaw: (base64: string, last: boolean) => Promise<string>;
  /** iPhone and iPad only. */
  inflateRaw: (base64: string) => Promise<string>;
  /** Android only: keeps a stream to open and answers its handle; `inflateNext` answers null after the last part. */
  inflateStart: (base64: string) => Promise<string>;
  inflateNext: (handle: string) => Promise<string | null>;
  listRecords: () => Promise<string[]>;
  writeRecord: (key: string, value: string) => Promise<null>;
  removeRecord: (key: string) => Promise<null>;
  showUploading: (channel: string, title: string, text: string, percent: number) => void;
  hideUploading: () => void;
};

const found = NativeModules.SpaceUpload as SpaceUploadNative | undefined;

export const native = (): SpaceUploadNative => {
  if (!found) throw new Error("upload_unavailable: @space/mobile-upload is not autolinked");
  return found;
};

export const bytesOf = (base64: string): Uint8Array => {
  const buffer = Buffer.from(base64, "base64");
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
};

/** Opens the system's file picker; null when the user picked nothing. */
export const pickFiles = async (mimeTypes: string[]): Promise<PickedFile[] | null> => (await native().pickFiles(mimeTypes)) ?? null;

/** Opens the system's folder picker and lists every file under the folder; null when the user picked nothing. */
export const pickFolder = async (): Promise<PickedFile[] | null> => (await native().pickFolder()) ?? null;

/** The files another app shared to this one, once; null when nothing new was shared. */
export const takeSharedFiles = async (): Promise<PickedFile[] | null> => (await native().takeSharedFiles()) ?? null;

/** Runs when another app shares files while this one is already open; read them with {@link takeSharedFiles}. */
export const onFilesShared = (listener: () => void): (() => void) => {
  const subscription = new NativeEventEmitter(native() as never).addListener("SpaceUploadShared", () => listener());
  return () => subscription.remove();
};

/** Gives back a picked or shared file that ends up in no import. */
export const releaseFile = async (file: Pick<UploadFile, "uri">): Promise<void> => void (await native().releaseFile(file.uri));

/** Bytes of a file brought into JS: for headers and tags, never for a whole song or book. */
export const readFileRange = async (uri: string, offset: number, length: number): Promise<Uint8Array> =>
  bytesOf(await native().readRange(uri, offset, length));

/** SHA-256 of a whole file, in lowercase hex. */
export const hashFile = (uri: string) => native().hashFile(uri);

export const readSealed = async (handle: string, offset: number, length: number) => bytesOf(await native().readSealed(handle, offset, length));

export const uploadRecords: UploadStore = {
  list: () => native().listRecords(),
  write: async (key, value) => void (await native().writeRecord(key, value)),
  remove: async (key) => void (await native().removeRecord(key)),
};
