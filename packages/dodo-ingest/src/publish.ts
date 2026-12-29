import { DODO_OP_STREAM_VERSION, type DodoLibraryOp } from "@space/dodo-library-db-definition";
import type { fetchLibrarySnapshot, publishLibrarySnapshot } from "@space/library-db-runtime/snapshotTransport";
import { type LibraryEditsState, publishLibraryEdits } from "@space/shared/libraryEdits";
import { isLibraryPublishConflict } from "@space/shared/libraryPublishConflict";
import { applyDodoOps, openDodoLibrary, serializeDodoLibrary, type DodoLibraryDb } from "./library";

export const DODO_APP_ID = "dodo" as const;

/** The two snapshot calls a save makes; tests swap them for in-memory fakes. */
export type DodoSnapshotTransport = {
  fetchSnapshot: typeof fetchLibrarySnapshot;
  publishSnapshot: typeof publishLibrarySnapshot;
};

/** An open library and the server version it was read at (0: the server has none yet). */
export type DodoLibraryState = LibraryEditsState<DodoLibraryDb>;

export type DodoPublishOptions = {
  transport: DodoSnapshotTransport;
  token: string;
  libraryKeyBase64: string;
  log?: (message: string) => void;
};

/** The account's latest Dodo library, opened (a new empty one when there is none). */
export const fetchDodoLibraryState = async ({ transport, token, libraryKeyBase64, log }: DodoPublishOptions): Promise<DodoLibraryState> => {
  const snapshot = await transport.fetchSnapshot({ token, keyBase64: libraryKeyBase64, appId: DODO_APP_ID });
  log?.(snapshot ? `[dodo-publish] library snapshot v${snapshot.snapshotVersion}` : "[dodo-publish] no library snapshot yet");
  return { db: openDodoLibrary(snapshot?.dbBytes ?? null), baseVersion: snapshot?.snapshotVersion ?? 0 };
};

/** Saves `state.db`, which already holds this save's ops, through the shared replay loop (`publishLibraryEdits`). */
export const publishDodoEdits = (
  state: DodoLibraryState,
  replay: (latest: DodoLibraryDb) => readonly DodoLibraryOp[],
  options: DodoPublishOptions
): Promise<number> =>
  publishLibraryEdits(state, replay, {
    loadLatest: () => fetchDodoLibraryState(options),
    applyOps: applyDodoOps,
    publish: async (db, baseVersion) =>
      (
        await options.transport.publishSnapshot({
          token: options.token,
          keyBase64: options.libraryKeyBase64,
          dbBytes: serializeDodoLibrary(db),
          baseVersion,
          appId: DODO_APP_ID,
          opStreamVersion: DODO_OP_STREAM_VERSION,
        })
      ).version,
    isConflict: isLibraryPublishConflict,
    close: (db) => db.close(),
    log: (message) => options.log?.(`[dodo-publish] ${message}`),
  });
