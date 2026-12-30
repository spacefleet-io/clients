/** A computer's own copy of an app's library, sealed with the library key: the app opens it with no connection (OFFL-NET-01). */
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { decryptBytesToBytes, encryptBytesToBytes } from "./crypto";

const SEALED = "library.sealed";
const VERSION = "library.json";

export const saveLibraryCopy = async (dir: string, keyBase64: string, dbBytes: Uint8Array, version: number | null): Promise<void> => {
  await fs.mkdir(dir, { recursive: true });
  const sealed = await encryptBytesToBytes(keyBase64, dbBytes);
  const target = join(dir, SEALED);
  await fs.writeFile(`${target}.tmp`, sealed);
  await fs.rename(`${target}.tmp`, target);
  await fs.writeFile(join(dir, VERSION), JSON.stringify({ version }));
};

/** The copy kept in `dir`, opened with the library key; null when none is kept or it cannot be opened. */
export const openLibraryCopy = async (dir: string, keyBase64: string): Promise<{ dbBytes: Uint8Array; version: number | null } | null> => {
  try {
    const sealed = new Uint8Array(await fs.readFile(join(dir, SEALED)));
    const { version } = JSON.parse(await fs.readFile(join(dir, VERSION), "utf8")) as { version: number | null };
    return { dbBytes: await decryptBytesToBytes(keyBase64, sealed), version };
  } catch {
    return null;
  }
};

export const removeLibraryCopy = async (dir: string): Promise<void> => {
  await Promise.all([SEALED, `${SEALED}.tmp`, VERSION].map((name) => fs.rm(join(dir, name), { force: true })));
};
