// The covers of the phone's open library (./covers), on the device: downloaded and opened with the library's session and
// kept as files in the app's private cache folder.
import { Buffer } from "buffer";
import { downloadStorageObjectViaTunnel } from "@space/shared/api";
import type { SpaceAppId } from "@space/shared/appScope";
import { decryptBytesToBytes } from "../libraryEnvelope";
import { createPhoneCovers, type PhoneCovers } from "./covers";
import type { PhoneLibraryCopy } from "./library-copy";

/** The part of `react-native-fs` the kept covers use. */
export type PhoneCoverDeviceFiles = {
  CachesDirectoryPath: string;
  exists: (path: string) => Promise<boolean>;
  mkdir: (dir: string) => Promise<void>;
  writeFile: (path: string, contents: string, encoding: "base64") => Promise<void>;
  moveFile: (from: string, to: string) => Promise<void>;
  unlink: (path: string) => Promise<void>;
  readDir: (dir: string) => Promise<Array<{ name: string; size: number | string; mtime: Date | undefined; isFile: () => boolean }>>;
  touch: (path: string, mtime: Date) => Promise<unknown>;
};

export const createPhoneLibraryCovers = ({
  app,
  files,
  library,
  log,
}: {
  app: SpaceAppId;
  files: PhoneCoverDeviceFiles;
  library: Pick<PhoneLibraryCopy, "openSession">;
  log: (event: string, payload: Record<string, unknown>) => void;
}): PhoneCovers =>
  createPhoneCovers({
    app,
    dir: `${files.CachesDirectoryPath}/${app}-covers`,
    files: {
      exists: (path) => files.exists(path),
      mkdir: (dir) => files.mkdir(dir),
      writeBytes: (path, bytes) => files.writeFile(path, Buffer.from(bytes).toString("base64"), "base64"),
      move: (from, to) => files.moveFile(from, to),
      remove: (path) => files.unlink(path).catch(() => undefined),
      removeDir: (dir) => files.unlink(dir).catch(() => undefined),
      list: async (dir) =>
        (await files.readDir(dir).catch(() => []))
          .filter((item) => item.isFile())
          .map((item) => ({ name: item.name, size: Number(item.size), usedAt: item.mtime?.getTime() ?? 0 })),
      touch: (path) => files.touch(path, new Date()).then(() => undefined),
    },
    download: async (objectKey) =>
      downloadStorageObjectViaTunnel(library.openSession().token, objectKey, { clientType: "mobile", clientVersion: `${app}-mobile`, purpose: "library" }),
    open: async (sealed) => decryptBytesToBytes(library.openSession().libraryKey, sealed),
    log,
  });
