/**
 * PAR-PERF-01: the Songs list's sorts and filters, and the songs of the playlists that keep themselves up to date,
 * worked out on a worker so a 100,000-song library never freezes the window. The worker holds a copy of the library's
 * song facts (sent once per library, in slices small enough never to hold the window up) and answers each request
 * with the positions of the songs it keeps, in order, over the WHOLE library: the same lists `shownParrotSongs` and
 * `parrotSmartPlaylistSongs` give, never a list cut to what is on screen.
 *
 * Nothing here touches the DOM: the window side talks to any port with `postMessage` and a `message` listener (a Web
 * Worker in the desktop app), and the worker side is a plain message handler its entry file wires to `self`.
 */
import {
  parrotSmartPlaylistSongs,
  shownParrotSongs,
  type ParrotLibraryFilters,
  type ParrotLibrarySongFacts,
  type ParrotLibraryTabPrefs,
  type ParrotSmartPlaylistSort,
  type ParrotSongMatchContext,
} from "./libraryView";

/** One list the worker works out: the Songs tab's, or a playlist that keeps itself up to date. */
export type ParrotSongsQuery =
  | { kind: "shown"; prefs: ParrotLibraryTabPrefs<"songs"> }
  | { kind: "smart"; filters: ParrotLibraryFilters; sorted?: ParrotSmartPlaylistSort | null };

/** What the window sends: the library's songs in slices, what the filters look across, then the lists to work out. */
export type ParrotSongsWorkerRequest =
  | { type: "songs"; generation: number; start: number; total: number; songs: ParrotLibrarySongFacts[] }
  | { type: "context"; context: ParrotSongMatchContext }
  | { type: "run"; id: number; queries: ParrotSongsQuery[] };

/** What the worker answers: each list as the songs' positions in the library it was sent. */
export type ParrotSongsWorkerReply = { type: "done"; id: number; orders: Int32Array[] } | { type: "failed"; id: number; message: string };

/** Below this many songs the lists are worked out at once in the window: a worker's round trip would only add a blink. */
export const PARROT_SONGS_WORKER_MIN = 2_000;

/** Songs per message: one slice is copied to the worker well within a frame. */
const CHUNK = 2_000;

/** The facts the sorts and filters read (`ParrotLibrarySongFacts`), without the rest of a library row. */
export const parrotSongFacts = (song: ParrotLibrarySongFacts): ParrotLibrarySongFacts => ({
  id: song.id,
  albumId: song.albumId,
  title: song.title,
  artistName: song.artistName,
  artistId: song.artistId,
  albumTitle: song.albumTitle,
  durationMs: song.durationMs,
  year: song.year,
  genre: song.genre,
  lossless: song.lossless,
  hasLyrics: song.hasLyrics,
  bpm: song.bpm,
  fields: song.fields,
  addedAt: song.addedAt,
});

/** A query's list, run where it is called (the worker, or the window for a small library). */
export const parrotSongsQueryList = <S extends ParrotLibrarySongFacts>(songs: readonly S[], query: ParrotSongsQuery, context: ParrotSongMatchContext): S[] =>
  query.kind === "shown" ? shownParrotSongs(songs, query.prefs, context) : parrotSmartPlaylistSongs(songs, query.filters, context, query.sorted);

/** Same query, same list: what a cached list is found by. */
export const parrotSongsQueryKey = (query: ParrotSongsQuery) => JSON.stringify(query);

const positionsOf = <S>(songs: readonly S[], index: Map<S, number>, list: readonly S[]) => {
  const order = new Int32Array(list.length);
  for (let i = 0; i < list.length; i++) order[i] = index.get(list[i]!)!;
  return order;
};

/**
 * The worker side: hand it each message; it answers through `reply` (the entry file posts the orders' buffers as
 * transferables, so a 100,000-song answer is not copied).
 */
export const parrotSongsWorker = (reply: (message: ParrotSongsWorkerReply) => void) => {
  let songs: ParrotLibrarySongFacts[] = [];
  let index = new Map<ParrotLibrarySongFacts, number>();
  let incoming: { generation: number; songs: ParrotLibrarySongFacts[]; received: number } | null = null;
  let context: ParrotSongMatchContext = { likedSongIds: new Set() };
  return (message: ParrotSongsWorkerRequest) => {
    switch (message.type) {
      case "songs": {
        if (message.start === 0 || incoming?.generation !== message.generation) {
          incoming = { generation: message.generation, songs: new Array<ParrotLibrarySongFacts>(message.total), received: 0 };
        }
        for (let i = 0; i < message.songs.length; i++) incoming.songs[message.start + i] = message.songs[i]!;
        incoming.received += message.songs.length;
        if (incoming.received >= message.total) {
          songs = incoming.songs;
          index = new Map(songs.map((song, at) => [song, at]));
          incoming = null;
        }
        return;
      }
      case "context":
        context = message.context;
        return;
      case "run":
        try {
          const started = performance.now();
          const orders = message.queries.map((query) => positionsOf(songs, index, parrotSongsQueryList(songs, query, context)));
          console.info("[parrot-songs-worker] run", JSON.stringify({ id: message.id, songs: songs.length, queries: message.queries.length, ms: Math.round(performance.now() - started) }));
          reply({ type: "done", id: message.id, orders });
        } catch (error) {
          reply({ type: "failed", id: message.id, message: error instanceof Error ? error.message : String(error) });
        }
    }
  };
};

/** The window's end of the worker: a Web Worker, or anything that posts and answers the same messages. */
export type ParrotSongsWorkerPort = {
  postMessage(message: ParrotSongsWorkerRequest): void;
  addEventListener(type: "message", listener: (event: { data: ParrotSongsWorkerReply }) => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  terminate(): void;
};

/** The window's client of the worker. */
export type ParrotSongsView = {
  /**
   * The lists `queries` keep over `songs`, as positions in `songs`. Each `lane` (the Songs tab, the playlists) keeps
   * only its latest request: one a newer request on the same lane replaces before it is sent resolves `null`. Rejects
   * when the worker fails, so the caller can work the lists out itself.
   */
  run(lane: string, songs: readonly ParrotLibrarySongFacts[], context: ParrotSongMatchContext, queries: readonly ParrotSongsQuery[]): Promise<Int32Array[] | null>;
  close(): void;
};

type Job = {
  songs: readonly ParrotLibrarySongFacts[];
  context: ParrotSongMatchContext;
  queries: readonly ParrotSongsQuery[];
  resolve: (orders: Int32Array[] | null) => void;
  reject: (error: Error) => void;
};

/**
 * Sends one request at a time; a new library goes over in slices of `chunk` songs, each in its own task (`nextTask`)
 * so the window keeps answering while a big library is copied.
 */
export const createParrotSongsView = (
  port: ParrotSongsWorkerPort,
  { chunk = CHUNK, nextTask = (run: () => void) => void setTimeout(run, 0) }: { chunk?: number; nextTask?: (run: () => void) => void } = {}
): ParrotSongsView => {
  const waiting = new Map<string, Job>();
  let sent: { id: number; job: Job } | null = null;
  let loaded: readonly ParrotLibrarySongFacts[] | null = null;
  let loading: readonly ParrotLibrarySongFacts[] | null = null;
  let postedContext: ParrotSongMatchContext | null = null;
  let generation = 0;
  let lastId = 0;
  let broken: Error | null = null;

  const fail = (error: Error) => {
    broken = error;
    console.warn("[parrot-songs-view] worker failed; the window works the lists out", error.message);
    for (const job of waiting.values()) job.reject(error);
    waiting.clear();
    sent?.job.reject(error);
    sent = null;
  };

  const load = (songs: readonly ParrotLibrarySongFacts[]) => {
    loading = songs;
    loaded = null;
    const ofLoad = ++generation;
    const started = performance.now();
    const step = (start: number) => {
      if (broken || loading !== songs) return;
      // A newer library is waiting: this one is not needed any more.
      if (![...waiting.values()].some((job) => job.songs === songs)) {
        loading = null;
        pump();
        return;
      }
      const end = Math.min(start + chunk, songs.length);
      port.postMessage({ type: "songs", generation: ofLoad, start, total: songs.length, songs: songs.slice(start, end).map(parrotSongFacts) });
      if (end < songs.length) return nextTask(() => step(end));
      loading = null;
      loaded = songs;
      console.info("[parrot-songs-view] library sent", JSON.stringify({ songs: songs.length, slices: Math.ceil(songs.length / chunk) || 1, ms: Math.round(performance.now() - started) }));
      pump();
    };
    step(0);
  };

  const pump = () => {
    if (broken || sent || loading) return;
    const next = waiting.entries().next();
    if (next.done) return;
    const [lane, job] = next.value;
    if (job.songs !== loaded) return load(job.songs);
    waiting.delete(lane);
    if (job.context !== postedContext) {
      postedContext = job.context;
      const { likedSongIds, genreIndex, songFields } = job.context;
      port.postMessage({ type: "context", context: { likedSongIds, genreIndex, songFields } });
    }
    sent = { id: ++lastId, job };
    port.postMessage({ type: "run", id: sent.id, queries: [...job.queries] });
  };

  port.addEventListener("message", ({ data }) => {
    if (!sent || data.id !== sent.id) return;
    const { job } = sent;
    sent = null;
    if (data.type === "done") job.resolve(data.orders);
    else job.reject(new Error(data.message));
    pump();
  });
  port.addEventListener("error", (event) => {
    const message = event && typeof event === "object" && "message" in event ? String(event.message) : "unknown";
    fail(new Error(`worker error: ${message}`));
  });

  return {
    run: (lane, songs, context, queries) => {
      const { promise, resolve, reject } = Promise.withResolvers<Int32Array[] | null>();
      if (broken) {
        reject(broken);
        return promise;
      }
      waiting.get(lane)?.resolve(null);
      waiting.delete(lane);
      waiting.set(lane, { songs, context, queries, resolve, reject });
      pump();
      return promise;
    },
    close: () => {
      broken = new Error("closed");
      for (const job of waiting.values()) job.resolve(null);
      waiting.clear();
      sent?.job.resolve(null);
      sent = null;
      port.terminate();
    },
  };
};
