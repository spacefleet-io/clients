// Covers on the phone (PAR-META-04: the picture built into the files, stored by the import). A cover is a
// sealed object in the user's own storage (PAR-COPY-01): it is downloaded once, opened with the library key and kept
// in the app's private cache folder as a file React Native's <Image> shows. A cover's key is a random name whose
// content never changes, so a kept file never goes stale. Lists never wait for covers: each tile asks for its own
// picture, and the drawn picture shows until it is there. A cover already in the folder is answered at once; the others
// download a few at a time in the order the user sees them (`@space/shared/artworkQueue`, UX-WAIT-07), and one whose
// tiles have all gone before its turn is not downloaded. The folder holds at most `maxBytes` (PAR-COPY-01: the local copy is bounded
// by bytes, kept across restarts, cleared on sign-out): a cover shown marks its file as just used once per run, and
// after each download the least recently shown covers past the bound are deleted and forgotten, so the next look
// fetches them from the user's storage again (never looked up anew). The device parts (download, open, files) are
// passed in, so the rules here run in unit tests.

import type { SpaceAppId } from "@space/shared/appScope";
import { ArtworkDownloadDropped, createArtworkQueue, type ArtworkPlace } from "@space/shared/artworkQueue";
import { createCoverCache } from "@space/shared/coverCache";
import { COVER_KEEP_BYTES, coversToDrop, type KeptCover } from "@space/shared/coverPicture";

export type PhoneCoverFiles = {
  exists(path: string): Promise<boolean>;
  mkdir(dir: string): Promise<void>;
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Renames a file, replacing what is there. */
  move(from: string, to: string): Promise<void>;
  /** Deletes a file; a missing one is no error. */
  remove(path: string): Promise<void>;
  removeDir(dir: string): Promise<void>;
  /** The files in `dir` with their size and when each was last used (ms); none when it is missing. */
  list(dir: string): Promise<KeptCover[]>;
  /** Marks a file as just used. */
  touch(path: string): Promise<void>;
};

export type PhoneCovers = {
  /**
   * Asks for a cover on behalf of a picture standing at `place` (read again before each download). `leave()` says the
   * picture has gone: a cover nobody waits for any more is not downloaded and answers null.
   */
  ask(objectKey: string, place: () => ArtworkPlace): { uri: Promise<string | null>; leave: () => void };
  /**
   * The `file://` address of the cover stored under `objectKey`, before any tile's; null when there is none or it
   * cannot be had.
   */
  uriFor(objectKey: string | null | undefined): Promise<string | null>;
  /** The address of a cover already kept in this run, answered at once (a tile shows it without fading in); else null. */
  kept(objectKey: string | null | undefined): string | null;
  /** A kept cover whose picture would not load: its file is deleted and the cover fetched once more. */
  refetch(objectKey: string | null | undefined): Promise<string | null>;
  /** Sign-out: every kept cover goes. */
  clear(): Promise<void>;
};

/** The kept file's name: the cover's random key, made safe for a file name. */
export const phoneCoverFileName = (objectKey: string) => `${objectKey.replace(/[^A-Za-z0-9._-]/g, "_")}.img`;

/** The picture a tile shows over its drawing: the cover unless that one failed to load (`failedUri`). */
export const phoneCoverFace = (uri: string | null | undefined, failedUri: string | null) => (uri && uri !== failedUri ? uri : null);

/** Before every tile: what plays now, or a picture that is not in a list. */
export const FRONT_PLACE: ArtworkPlace = { onScreen: true, inRow: true, row: Number.MIN_SAFE_INTEGER, column: 0 };

export const createPhoneCovers = (input: {
  /** Names the log's events. */
  app: SpaceAppId;
  dir: string;
  /** Bytes of covers kept on disk; defaults to `COVER_KEEP_BYTES.phone`. */
  maxBytes?: number;
  files: PhoneCoverFiles;
  download(objectKey: string): Promise<Uint8Array>;
  open(sealed: Uint8Array): Promise<Uint8Array>;
  log(event: string, payload: Record<string, unknown>): void;
}): PhoneCovers => {
  const pathFor = (objectKey: string) => `${input.dir}/${phoneCoverFileName(objectKey)}`;
  const maxBytes = input.maxBytes ?? COVER_KEEP_BYTES.phone;
  // The keys behind the file names seen in this run, so a dropped file's address is forgotten too.
  const keyOf = new Map<string, string>();
  // Files already marked as used in this run: a tile showing again costs no file write.
  const touched = new Set<string>();
  const markShown = (objectKey: string) => {
    if (touched.has(objectKey)) return;
    touched.add(objectKey);
    input.files.touch(pathFor(objectKey)).catch(() => undefined);
  };
  // One trim at a time, after covers were written. It lists the whole folder, so one waiting serves every cover written
  // before it starts, and no tile waits for it.
  let trimming = Promise.resolve();
  let trimWaiting = false;
  let newest = "";
  const trim = (justKept: string) => {
    newest = justKept;
    if (trimWaiting) return;
    trimWaiting = true;
    trimming = trimming.then(async () => {
      trimWaiting = false;
      const kept = (await input.files.list(input.dir)).filter((file) => file.name.endsWith(".img"));
      const drop = coversToDrop(kept, maxBytes, phoneCoverFileName(newest));
      for (const name of drop) {
        await input.files.remove(`${input.dir}/${name}`);
        const objectKey = keyOf.get(name);
        if (objectKey) {
          cache.forget(objectKey);
          touched.delete(objectKey);
        }
      }
      if (drop.length) input.log(`${input.app}.cover.dropped`, { kept: kept.length, dropped: drop.length, maxBytes });
    }).catch((error: unknown) =>
      input.log(`${input.app}.cover.trim-failed`, { message: error instanceof Error ? error.message : String(error) })
    );
  };
  const queue = createArtworkQueue();
  // How many pictures wait for each cover: none left by the time its file was looked for, and it is not downloaded.
  const askers = new Map<string, number>();
  const cache = createCoverCache({
    // The queue limits the downloads; the look for a kept file must not wait for one.
    concurrency: Number.POSITIVE_INFINITY,
    async fetch(objectKey) {
      const path = pathFor(objectKey);
      keyOf.set(phoneCoverFileName(objectKey), objectKey);
      if (await input.files.exists(path)) markShown(objectKey);
      else {
        if (!askers.get(objectKey)) throw new ArtworkDownloadDropped();
        await queue.run(objectKey, async () => {
          const started = Date.now();
          const sealed = await input.download(objectKey);
          const bytes = await input.open(sealed);
          await input.files.mkdir(input.dir);
          // Written under a temporary name and renamed once whole: a write cut short (the app killed, a full disk)
          // never leaves a broken picture under the name `exists` answers for.
          await input.files.writeBytes(`${path}.part`, bytes);
          await input.files.move(`${path}.part`, path);
          input.log(`${input.app}.cover.kept`, { objectKey, sealed: sealed.byteLength, bytes: bytes.byteLength, ms: Date.now() - started });
        });
        trim(objectKey);
      }
      return `file://${path}`;
    },
    // A failure is tried again on the next look; a kept file is answered at once from then on.
    failed: (objectKey, error) => {
      if (error instanceof ArtworkDownloadDropped) return;
      input.log(`${input.app}.cover.failed`, { objectKey, message: error instanceof Error ? error.message : String(error) });
    },
  });
  const ask: PhoneCovers["ask"] = (objectKey, place) => {
    if (cache.peek(objectKey)) markShown(objectKey);
    const unwatch = queue.watch(objectKey, place);
    askers.set(objectKey, (askers.get(objectKey) ?? 0) + 1);
    const leave = () => {
      unwatch();
      const left = askers.get(objectKey)! - 1;
      if (left) askers.set(objectKey, left);
      else askers.delete(objectKey);
    };
    return { uri: cache.load(objectKey), leave };
  };
  const uriFor: PhoneCovers["uriFor"] = (objectKey) => {
    if (!objectKey) return Promise.resolve(null);
    const { uri, leave } = ask(objectKey, () => FRONT_PLACE);
    return uri.finally(leave);
  };

  return {
    ask,
    uriFor,
    kept: (objectKey) => {
      const uri = objectKey ? cache.peek(objectKey) : null;
      if (uri) markShown(objectKey!);
      return uri;
    },
    refetch: async (objectKey) => {
      if (!objectKey) return null;
      cache.forget(objectKey);
      touched.delete(objectKey);
      await input.files.remove(pathFor(objectKey));
      input.log(`${input.app}.cover.refetch`, { objectKey });
      return uriFor(objectKey);
    },
    clear: async () => {
      cache.release();
      queue.release();
      touched.clear();
      keyOf.clear();
      await input.files.removeDir(input.dir);
    },
  };
};

/** Where the screens' pictures ask for covers: the open library's cache, set by `lib/library`; none in unit tests. */
export type PhoneCoverSource = Pick<PhoneCovers, "ask" | "kept" | "refetch">;

let source: PhoneCoverSource | null = null;

export const setPhoneCoverSource = (next: PhoneCoverSource | null) => {
  source = next;
};

export const phoneCoverSource = () => source;
