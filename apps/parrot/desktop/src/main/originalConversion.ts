import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { decryptMediaObject, sealMediaObjectWithPadding } from "@space/media-crypto";
import {
  parrotMoveSwitch,
  runParrotOriginalConversion,
  type ParrotChunkReads,
  type ParrotLibraryQuery,
  type ParrotOriginalConversionArgs,
  type ParrotOriginalConversionMemory,
  type ParrotOriginalConversionReport,
  type ParrotOriginalCover,
  type ParrotOriginalPicture,
} from "@space/parrot-core";
import type { ParrotLibraryOp } from "@space/parrot-library-db-definition";

/**
 * PAR-FMT-01 (split originals, Chris 2026-12-18): the songs a library stored whole before are stored again in parts, in
 * the background, by `runParrotOriginalConversion`. This is the desktop's wiring of it: the pass runs only once the
 * library loaded and only when the account's library meta says `splitOriginals: true`; an import starting and the
 * sign-out stop it (the next pass carries on from `parrot-convert.json`, which the sign-out removes).
 * PRIV-SRV-07: with `moveStoredNames: true` the same pass moves the songs stored under recognisable names.
 */

/** The signed-in account and its library key, once its library is loaded; null otherwise. */
export type OriginalConversionSession = { token: string; key: string };

/** How each converted piece is stored: as an import stores its pieces (importer.ts), STOR-USE-02. */
export type OriginalConversionUploadOptions = {
  objectNamespace: "media";
  contentType: "application/octet-stream";
  counting: { role: "source"; declaredBytes: number };
  placementId: string;
  clientType: string;
};

export type OriginalConversionDeps = {
  session: () => OriginalConversionSession | null;
  /** The account's library meta: read at each pass start, and again during a move. */
  meta: (token: string) => Promise<{ splitOriginals?: boolean; moveStoredNames?: boolean }>;
  /** Whether the open library is `session`'s, at the version last published. */
  current: (session: OriginalConversionSession) => Promise<boolean>;
  /** The account's free room; null = no limit. */
  freeBytes: (token: string) => Promise<number | null>;
  query: () => ParrotLibraryQuery;
  download: (token: string, objectKey: string) => Promise<Uint8Array>;
  upload: (token: string, rawKey: string, sealed: Uint8Array, options: OriginalConversionUploadOptions) => Promise<string>;
  deleteObjects: (token: string, objectKeys: string[]) => Promise<void>;
  reads: ParrotChunkReads;
  /** PAR-PLAY-17: resolves once no song is waiting for its first sound. */
  whenFree: () => Promise<void>;
  /** Publishes what `rebase` plans on the library being published (again on a 409 replay); false when it could not. */
  publish: (rebase: (query: ParrotLibraryQuery) => Promise<ParrotLibraryOp[]>, session: OriginalConversionSession, signal: AbortSignal) => Promise<boolean>;
  storeCover?: (picture: ParrotOriginalPicture, session: OriginalConversionSession) => Promise<ParrotOriginalCover | null>;
  /** Where this computer remembers the pass (`ParrotOriginalConversionMemory`). */
  memoryFile: string;
  clientType: string;
  oldKeysGraceMs?: number;
  newId: () => string;
  now: () => number;
  log: (line: string) => void;
  fail: (line: string) => void;
  /** The engine; a test gives its own. */
  run?: (args: ParrotOriginalConversionArgs) => Promise<ParrotOriginalConversionReport>;
};

export type OriginalConversion = {
  /** Starts a pass unless one runs (a pass still stopping is waited for first). */
  start: () => void;
  /** Stops the pass between two steps; `reason` is logged. */
  stop: (reason: string) => void;
  /** Sign-out: stops the pass and removes what this computer remembered of it. */
  forget: () => void;
  readonly running: boolean;
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Reads the memory file; anything missing or damaged reads as nothing remembered (the engine starts afresh). */
export const readOriginalConversionMemory = (file: string, log: (line: string) => void): ParrotOriginalConversionMemory | null => {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    // Written only by `writeMemory` below; a file cut short or edited by hand fails the parse or the shape check.
    const stored = JSON.parse(text) as Partial<ParrotOriginalConversionMemory> | null;
    if (typeof stored?.pending !== "object" || stored.pending === null || typeof stored.skipped !== "object" || stored.skipped === null) {
      throw new Error("not a conversion memory");
    }
    return { pending: stored.pending, skipped: stored.skipped };
  } catch (error) {
    log(`[parrot-convert] memory unreadable, starting afresh: ${errorText(error)}`);
    return null;
  }
};

export const createOriginalConversion = (deps: OriginalConversionDeps): OriginalConversion => {
  const run = deps.run ?? runParrotOriginalConversion;
  let pass: { stop: AbortController; done: Promise<void> } | null = null;
  /** Bumped by each sign-out: a pass started before it (even one still stopping) no longer writes the memory file. */
  let account = 0;

  const writeMemory = (next: ParrotOriginalConversionMemory, passAccount: number) => {
    // A stopped pass may still be between two steps after `forget` removed the file: writing would hand it to the next account.
    if (passAccount !== account) {
      deps.log("[parrot-convert] memory not written: signed out");
      return;
    }
    // Written whole then moved: a quit in the middle never leaves half a file.
    const temp = `${deps.memoryFile}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(next));
      renameSync(temp, deps.memoryFile);
    } catch (error) {
      deps.fail(`[parrot-convert] could not remember the pass: ${errorText(error)}`);
    }
  };

  const argsFor = (
    session: OriginalConversionSession,
    signal: AbortSignal,
    on: { split: boolean; moveSwitch: () => Promise<boolean> }
  ): ParrotOriginalConversionArgs => {
    const { token, key } = session;
    const libraryKey = Buffer.from(key, "base64");
    const passAccount = account;
    return {
      query: deps.query,
      download: (objectKey) => deps.download(token, objectKey),
      open: (sealed) => new Uint8Array(decryptMediaObject(sealed, key)),
      seal: (plain) => new Uint8Array(sealMediaObjectWithPadding(plain, libraryKey)),
      upload: (rawKey, sealed, { placementId, declaredBytes }) =>
        deps.upload(token, rawKey, sealed, {
          objectNamespace: "media",
          contentType: "application/octet-stream",
          counting: { role: "source", declaredBytes },
          placementId,
          clientType: deps.clientType,
        }),
      deleteObjects: (objectKeys) => deps.deleteObjects(token, objectKeys),
      reads: deps.reads,
      whenFree: deps.whenFree,
      split: on.split,
      // The library key replaced meanwhile: pieces sealed with the old one must not be stored any more.
      moveNames: async () => deps.session()?.key === key && (await on.moveSwitch()),
      current: () => deps.current(session),
      freeBytes: () => deps.freeBytes(token),
      publish: async (rebase) => {
        if (!(await deps.publish(rebase, session, signal))) throw new Error("the library could not be published");
      },
      storeCover: deps.storeCover ? (picture) => deps.storeCover!(picture, session) : undefined,
      memory: { read: () => readOriginalConversionMemory(deps.memoryFile, deps.log), write: (next) => writeMemory(next, passAccount) },
      newId: deps.newId,
      now: deps.now,
      signal,
      log: deps.log,
      oldKeysGraceMs: deps.oldKeysGraceMs,
    };
  };

  const stop = (reason: string) => {
    if (!pass || pass.stop.signal.aborted) return;
    deps.log(`[parrot-convert] stopping: ${reason}`);
    pass.stop.abort(new Error(reason));
  };

  return {
    start: () => {
      if (pass && !pass.stop.signal.aborted) return;
      const session = deps.session();
      if (!session) {
        deps.log("[parrot-convert] not started: no library loaded");
        return;
      }
      const previous = pass?.done;
      const stopper = new AbortController();
      const done = (async () => {
        if (previous) {
          deps.log("[parrot-convert] waiting for the stopped pass to end");
          await previous;
        }
        stopper.signal.throwIfAborted();
        const { splitOriginals, moveStoredNames } = await deps.meta(session.token);
        stopper.signal.throwIfAborted();
        if (!splitOriginals && !moveStoredNames) {
          deps.log("[parrot-convert] skipped: splitOriginals and moveStoredNames off");
          return;
        }
        const moveSwitch = parrotMoveSwitch(async () => (await deps.meta(session.token)).moveStoredNames === true, deps.now);
        const started = deps.now();
        deps.log("[parrot-convert] pass starting");
        const report = await run(argsFor(session, stopper.signal, { split: splitOriginals === true, moveSwitch }));
        deps.log(`[parrot-convert] pass ended in ${deps.now() - started} ms: ${JSON.stringify(report)}`);
      })()
        .catch((error: unknown) => {
          if (stopper.signal.aborted) deps.log(`[parrot-convert] pass stopped: ${errorText(stopper.signal.reason)}`);
          else deps.fail(`[parrot-convert] pass could not run: ${errorText(error)}`);
        })
        .finally(() => {
          if (pass?.stop === stopper) pass = null;
        });
      pass = { stop: stopper, done };
    },
    stop,
    forget: () => {
      stop("sign-out");
      account++;
      rmSync(deps.memoryFile, { force: true });
      rmSync(`${deps.memoryFile}.tmp`, { force: true });
      deps.log("[parrot-convert] memory removed");
    },
    get running() {
      return pass !== null && !pass.stop.signal.aborted;
    },
  };
};
