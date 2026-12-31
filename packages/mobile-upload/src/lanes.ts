// One file's pieces sent several at a time (PAR-UP-02, DODO-ADD-07). No native code.

/** Pieces of one file in flight at once, as many as the computer's import sends. */
const PIECE_LANES = 4;

/**
 * Sends `pieces` in order, PIECE_LANES at a time; resolves to what `send` gave for each. A lane keeps the store it
 * opened for all its pieces. After a failure or a stop no new piece starts, and every lane has ended and closed its store
 * before this rejects: nothing is still being sent when the file is tried again.
 */
export const inLanes = async <Piece, Store extends { close: () => Promise<void> }, Sent>(
  pieces: readonly Piece[],
  { signal, open, send }: { signal: AbortSignal; open: () => Store; send: (store: Store, piece: Piece, idx: number) => Promise<Sent> }
): Promise<Sent[]> => {
  const sent = new Array<Sent>(pieces.length);
  let next = 0;
  let failure: { error: unknown } | null = null;
  const lane = async () => {
    const store = open();
    try {
      while (!failure && next < pieces.length) {
        // React Native's signal has no reason, and not always `throwIfAborted`.
        if (signal.aborted) throw new Error("aborted");
        const idx = next++;
        sent[idx] = await send(store, pieces[idx]!, idx);
      }
    } catch (error) {
      failure ??= { error };
    } finally {
      await store.close().catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PIECE_LANES, pieces.length) }, lane));
  // Read through a cast: the compiler does not see the lanes write it.
  const failed = failure as { error: unknown } | null;
  if (failed) throw failed.error;
  return sent;
};
