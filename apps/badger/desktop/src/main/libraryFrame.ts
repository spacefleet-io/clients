/**
 * The `badger.library.updated` frame (#671 R3). The runtime does not ship the library on every write: a frame says
 * which version it follows (`previousVersion`) and which titles' details changed (`changedMediaIds`, `null` = unknown).
 */
import type { LibrarySnapshot } from "../shared/libraryTypes";

/** The `badger.library.updated` payload fields the proxy reads (all optional on the wire). */
type LibraryFramePayload = {
  version?: unknown;
  previousVersion?: unknown;
  reason?: unknown;
  changedMediaIds?: unknown;
  snapshot?: unknown;
};

export type LibraryFrame = {
  version: number | undefined;
  previousVersion: number | undefined;
  reason: string;
  /** Media whose details changed; `null` = the runtime could not say (any title). */
  changedMediaIds: string[] | null;
  /** The embedded snapshot (only the `opened` frame carries one). */
  snapshot: LibrarySnapshot | null;
};

/** Narrow a frame payload. Unknown shapes degrade to "nothing known". */
export const readLibraryFrame = (payload: unknown): LibraryFrame => {
  // Frames come from the runtime's own typed publisher; every field is still
  // checked below because replayed frames may predate this shape.
  const body: LibraryFramePayload = typeof payload === "object" && payload !== null ? payload : {};
  const changed = body.changedMediaIds;
  return {
    version: typeof body.version === "number" ? body.version : undefined,
    previousVersion: typeof body.previousVersion === "number" ? body.previousVersion : undefined,
    reason: typeof body.reason === "string" ? body.reason : "",
    changedMediaIds:
      Array.isArray(changed) && changed.every((id): id is string => typeof id === "string") ? changed : null,
    // The runtime's `opened` frame embeds a LibrarySnapshot.
    snapshot: typeof body.snapshot === "object" && body.snapshot !== null ? (body.snapshot as LibrarySnapshot) : null,
  };
};
