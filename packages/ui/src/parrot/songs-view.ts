import { useEffect, useMemo, useState } from "react";
import {
  PARROT_SONGS_WORKER_MIN,
  parrotSongsQueryKey,
  parrotSongsQueryList,
  type ParrotLibrarySongFacts,
  type ParrotSongMatchContext,
  type ParrotSongsQuery,
  type ParrotSongsView,
} from "@space/parrot-core";

/** The lists of one run of `queries`, each over every song of `songs`. */
export type ParrotSongsLists<S> = { songs: readonly S[]; keys: readonly string[]; lists: readonly S[][] };

/**
 * PAR-PERF-01: the lists `queries` keep over the WHOLE library. With a worker (`view`) and a big library they are
 * worked out there and the last full answer stays shown until the next one lands, never a list sorted only in part;
 * without one, or for a small library, or once the worker failed, they are worked out here at once. `queries` is
 * kept between renders by the caller (`useMemo`); null asks for nothing (a tab not open).
 */
export function useParrotSongsQueries<S extends ParrotLibrarySongFacts>(
  view: ParrotSongsView | null | undefined,
  lane: string,
  songs: readonly S[],
  context: ParrotSongMatchContext,
  queries: readonly ParrotSongsQuery[] | null
): { done: ParrotSongsLists<S> | null; pending: boolean } {
  const [failed, setFailed] = useState(false);
  const [answered, setAnswered] = useState<ParrotSongsLists<S> | null>(null);
  const onWorker = Boolean(view) && !failed && songs.length >= PARROT_SONGS_WORKER_MIN;
  const keys = useMemo(() => queries?.map(parrotSongsQueryKey) ?? null, [queries]);
  const here = useMemo<ParrotSongsLists<S> | null>(
    () => (onWorker || !queries || !keys ? null : { songs, keys, lists: queries.map((query) => parrotSongsQueryList(songs, query, context)) }),
    [onWorker, songs, context, queries, keys]
  );
  useEffect(() => {
    if (!onWorker || !view || !queries || !keys) return;
    const started = performance.now();
    view.run(lane, songs, context, queries).then(
      (orders) => {
        if (!orders) return;
        const lists = orders.map((order) => Array.from(order, (at) => songs[at]!));
        console.info("[parrot-songs-view] answered", JSON.stringify({ lane, songs: songs.length, kept: lists.map((list) => list.length), ms: Math.round(performance.now() - started) }));
        setAnswered({ songs, keys, lists });
      },
      (error: Error) => {
        console.warn("[parrot-songs-view] the worker failed; lists are worked out in the window", JSON.stringify({ lane, message: error.message }));
        setFailed(true);
      }
    );
  }, [onWorker, view, lane, songs, context, queries, keys]);
  if (!onWorker) return { done: here, pending: false };
  const current = answered !== null && answered.songs === songs && keys !== null && answered.keys.join("\n") === keys.join("\n");
  return { done: answered, pending: queries !== null && !current };
}
