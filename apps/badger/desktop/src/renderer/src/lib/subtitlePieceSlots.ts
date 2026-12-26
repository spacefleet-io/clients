/**
 * PLAY-TRACK-07 on the desktop: a subtitle cut into 5-minute pieces (PLAY-TRACK-10) is never handed to mpv whole.
 * The launch payload gives sf.lua the piece for the start moment (its "launch piece"); from then on this follower
 * keeps, for the subtitle being shown, only the piece for the current moment and the next one in mpv, each as its own
 * external track: it downloads the next piece ahead of time, shows it when its window starts and removes the pieces
 * already passed. After a seek, the subtitle shows once its piece arrives. A subtitle not being shown keeps a single
 * track in mpv, so the subtitle menu can still switch to it. The subtitle menu (sf-select.lua) lists each subtitle
 * once, at the place of its first track: `sf-subtitle-pieces-json` names the piece files, before they are added.
 *
 * mpv cannot swap the file behind a track (`sub-reload` re-adds and reselects), hence one track per piece.
 */
import {
  buildScriptMessageCommand,
  buildSetPropertyCommand,
  buildSubAddCommand,
  buildSubRemoveCommand,
  LUA_CHANNELS,
  type MpvCommand,
  type MpvTrack,
  type SubtitlePiecesMenu,
} from "@space/mpv-protocol";
import {
  planSubtitlePieces,
  type SubtitlePiece,
  type SubtitlePieceFormat,
  type SubtitlePieces,
} from "@space/shared/subtitlePieces";

/** A pieced subtitle of the playing file, as the launch payload handed it to sf.lua. */
export type SubtitlePieceSlot = {
  /** The app's subtitle track id. */
  trackId: string;
  /** The title and language mpv lists it under (the launch payload's). */
  title: string;
  lang: string;
  pieces: SubtitlePieces;
  /** The piece the launch payload gave sf.lua in place of the whole file. */
  launchPiece: SubtitlePiece;
};

/**
 * The piece for the moment playback starts at (`seconds`): the window's piece, else the next one ahead, else the
 * last one before it (a stretch with nothing on screen), else the first. `null` only for an empty index.
 */
export const launchSubtitlePiece = (pieces: SubtitlePieces, seconds: number): SubtitlePiece | null => {
  const { show } = planSubtitlePieces(pieces, [], seconds);
  if (show !== null) return pieces.pieces.find((piece) => piece.index === show) ?? null;
  const window = Math.floor((Number.isFinite(seconds) && seconds > 0 ? seconds : 0) / pieces.pieceSeconds);
  return pieces.pieces.filter((piece) => piece.index <= window).at(-1) ?? pieces.pieces[0] ?? null;
};

export type PieceRef = { slot: SubtitlePieceSlot; piece: SubtitlePiece };
export type PieceAdd = PieceRef & { path: string; select: boolean };

export type PiecedSubtitleState = {
  /** mpv's `track-list`. */
  tracks: ReadonlyArray<MpvTrack>;
  /** mpv's `sid`: the shown track, null for Off. */
  sid: number | null;
  /** Playback position. */
  seconds: number;
  slots: ReadonlyArray<SubtitlePieceSlot>;
  /** Piece object key -> its file on disk, for the pieces downloaded so far: mpv lists a track by that path. */
  paths: ReadonlyMap<string, string>;
  /** Slot -> the lowest track id it had in this file: where the menu lists it. */
  firstIds: ReadonlyMap<string, number>;
};

export type PiecedSubtitlePlan = {
  /** Pieces of the shown subtitle's window not on disk yet. */
  fetch: PieceRef[];
  /** Pieces on disk the shown subtitle's window misses; `select` for the piece to show now. */
  add: PieceAdd[];
  /** The piece track to show (already in mpv), or null. */
  select: number | null;
  /** Piece tracks to remove: passed, left behind by a seek, duplicates, or extra tracks of a subtitle not shown. */
  remove: number[];
  /** Every piece file in mpv or in `add`: the menu must know a piece before mpv lists its track. */
  menu: SubtitlePiecesMenu;
  firstIds: Map<string, number>;
};

type HeldTrack = { id: number; index: number; path: string };

/**
 * What the follower does now (PLAY-TRACK-07), from mpv's tracks. Apply in order: add, select, remove. A track is a
 * piece of a slot when its file is one of the slot's downloaded pieces; any other track is left alone.
 */
export const planPiecedSubtitles = (state: PiecedSubtitleState): PiecedSubtitlePlan => {
  const { tracks, sid, seconds, slots, paths } = state;
  const owners = new Map<string, { slot: SubtitlePieceSlot; index: number }>();
  for (const slot of slots) {
    for (const piece of slot.pieces.pieces) {
      const path = paths.get(piece.objectKey);
      if (path) owners.set(path, { slot, index: piece.index });
    }
  }
  const held = new Map<string, HeldTrack[]>();
  let activeSlot: string | null = null;
  for (const track of tracks) {
    if (track?.type !== "sub" || typeof track.id !== "number") continue;
    const path = track["external-filename"] ?? "";
    const owner = owners.get(path);
    if (!owner) continue;
    const list = held.get(owner.slot.trackId) ?? [];
    list.push({ id: track.id, index: owner.index, path });
    held.set(owner.slot.trackId, list);
    if (track.id === sid) activeSlot = owner.slot.trackId;
  }

  const firstIds = new Map(state.firstIds);
  const plan: PiecedSubtitlePlan = { fetch: [], add: [], select: null, remove: [], menu: { files: {} }, firstIds };
  for (const slot of slots) {
    const slotTracks = (held.get(slot.trackId) ?? []).sort((a, b) => a.id - b.id);
    if (slotTracks.length === 0) continue;
    const lowest = Math.min(slotTracks[0].id, firstIds.get(slot.trackId) ?? Number.POSITIVE_INFINITY);
    firstIds.set(slot.trackId, lowest);
    for (const track of slotTracks) plan.menu.files[track.path] = lowest;
    if (slot.trackId === activeSlot && sid !== null) {
      // One track per piece: the shown one wins a duplicate (sf.lua re-adds its launch piece on a late list re-send).
      const byIndex = new Map<number, number>();
      for (const track of [...slotTracks].sort((a, b) => Number(b.id === sid) - Number(a.id === sid))) {
        if (byIndex.has(track.index)) plan.remove.push(track.id);
        else byIndex.set(track.index, track.id);
      }
      const window = planSubtitlePieces(slot.pieces, byIndex.keys(), seconds);
      for (const piece of window.add) {
        const path = paths.get(piece.objectKey);
        if (path) {
          plan.add.push({ slot, piece, path, select: piece.index === window.show });
          plan.menu.files[path] = lowest;
        } else plan.fetch.push({ slot, piece });
      }
      const showId = window.show === null ? undefined : byIndex.get(window.show);
      // Until the piece to show is in mpv, the shown track stays: removing it would turn the subtitle off.
      for (const index of window.drop) {
        const id = byIndex.get(index);
        if (id !== undefined && (showId !== undefined || id !== sid)) plan.remove.push(id);
      }
      if (showId !== undefined && showId !== sid) plan.select = showId;
    } else {
      // Not shown: one track is enough for the menu to switch to it; the follower moves it along once picked.
      for (const track of slotTracks.slice(1)) plan.remove.push(track.id);
    }
  }
  return plan;
};

/** How long a piece that failed to download waits before the follower asks for it again. */
export const PIECE_RETRY_MS = 10_000;

/** What the follower reads from mpv in one pass. */
export type PieceFollowerReading = { tracks: ReadonlyArray<MpvTrack>; sid: number | null; seconds: number | null };

export type PieceCacheEntry = { url: string; title: string; lang: string; format: SubtitlePieceFormat };

export type SubtitlePieceFollowerDeps = {
  /** The pieced subtitles of the playing file (empty when none, or offline). */
  slots: () => ReadonlyArray<SubtitlePieceSlot>;
  read: () => Promise<PieceFollowerReading>;
  /** mpv's `sid` alone: re-read right before a change, the user may have just picked another subtitle or Off. */
  readSid: () => Promise<number | null>;
  send: (command: MpvCommand) => Promise<unknown>;
  /** The playback URL of a stored object. */
  objectUrl: (objectKey: string) => Promise<string>;
  /** The file on disk for `entry`, downloading it unless `cachedOnly`; null when it is not there / failed. */
  cache: (entry: PieceCacheEntry, cachedOnly: boolean) => Promise<string | null>;
  // Test seam: the retry backoff reads the clock, and committed tests never wait on real time.
  now: () => number;
  log: (event: string, data: Record<string, unknown>) => void;
};

/**
 * Moves the shown pieced subtitle along with playback (PLAY-TRACK-07). `tick` runs one pass; the player calls it about
 * every second while the file plays, and the follower runs one more pass whenever a piece lands.
 */
export class SubtitlePieceFollower {
  private readonly paths = new Map<string, string>();
  private readonly downloads = new Map<string, Promise<void>>();
  private readonly failedAt = new Map<string, number>();
  private firstIds = new Map<string, number>();
  private lastMenu: string | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  constructor(private readonly deps: SubtitlePieceFollowerDeps) {}

  /** One pass now, or right after the pass in progress. */
  tick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
        } while (this.again && !this.stopped);
      } catch (error) {
        this.deps.log("pass failed", { error: error instanceof Error ? error.message : String(error) });
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** mpv loaded a new file: track ids restart, and the menu needs the list again. */
  newFile(): void {
    this.firstIds = new Map();
    this.lastMenu = null;
    this.deps.log("new file", { slots: this.deps.slots().length });
  }

  /** The session ended: no download that lands later touches mpv. */
  stop(): void {
    this.stopped = true;
  }

  // Test seam: committed tests await the background downloads (and the pass each one triggers) instead of sleeping.
  async settled(): Promise<void> {
    while (this.downloads.size > 0 || this.running) {
      await Promise.all([...this.downloads.values(), this.running]);
    }
  }

  private async pass(): Promise<void> {
    const slots = this.deps.slots();
    if (slots.length === 0 || this.stopped) return;
    await this.learnLaunchPaths(slots);
    const reading = await this.deps.read();
    if (reading.seconds === null || this.stopped) return;
    const plan = planPiecedSubtitles({
      tracks: reading.tracks,
      sid: reading.sid,
      seconds: reading.seconds,
      slots,
      paths: this.paths,
      firstIds: this.firstIds,
    });
    this.firstIds = plan.firstIds;
    for (const ref of plan.fetch) this.download(ref);
    await this.sendMenu(plan.menu);
    const changes = plan.add.length > 0 || plan.select !== null || plan.remove.length > 0;
    if (changes) {
      const sid = await this.deps.readSid();
      if (sid !== reading.sid || this.stopped) {
        this.deps.log("pass skipped: subtitle changed meanwhile", { planned: reading.sid, sid });
        this.again = true;
        return;
      }
      for (const add of plan.add) {
        const result = await this.deps.send(buildSubAddCommand(add.path, add.select ? "select" : "auto", add.slot.title, add.slot.lang));
        this.deps.log("piece added", { trackId: add.slot.trackId, index: add.piece.index, select: add.select, path: add.path, result });
      }
      if (plan.select !== null) {
        const result = await this.deps.send(buildSetPropertyCommand("sid", plan.select));
        this.deps.log("piece shown", { sid: plan.select, result });
      }
      for (const id of plan.remove) {
        const result = await this.deps.send(buildSubRemoveCommand(id));
        this.deps.log("piece removed", { id, result });
      }
      this.deps.log("pass", {
        seconds: reading.seconds,
        sid: reading.sid,
        added: plan.add.map((add) => `${add.slot.trackId}#${add.piece.index}`),
        select: plan.select,
        removed: plan.remove,
        fetching: plan.fetch.map((ref) => `${ref.slot.trackId}#${ref.piece.index}`),
      });
      // The next pass reads the tracks these changes left.
      this.again = true;
    }
  }

  private async sendMenu(menu: SubtitlePiecesMenu): Promise<void> {
    const json = JSON.stringify(menu);
    if (json === this.lastMenu) return;
    const result = await this.deps.send(buildScriptMessageCommand(LUA_CHANNELS.SUBTITLE_PIECES_JSON, menu));
    this.lastMenu = json;
    this.deps.log("menu list sent", { ...menu, result });
  }

  /** The launch pieces are in mpv under their file on disk (sf.lua got them from the payload): learn those paths. */
  private async learnLaunchPaths(slots: ReadonlyArray<SubtitlePieceSlot>): Promise<void> {
    for (const slot of slots) {
      const { objectKey } = slot.launchPiece;
      if (this.paths.has(objectKey)) continue;
      const path = await this.deps.cache(await this.entryFor(slot, objectKey), true);
      if (path) {
        this.paths.set(objectKey, path);
        this.deps.log("launch piece on disk", { trackId: slot.trackId, index: slot.launchPiece.index, path });
      }
    }
  }

  private download({ slot, piece }: PieceRef): void {
    const key = piece.objectKey;
    const failed = this.failedAt.get(key);
    if (this.downloads.has(key) || (failed !== undefined && this.deps.now() - failed < PIECE_RETRY_MS)) return;
    const startedAt = this.deps.now();
    this.deps.log("piece download", { trackId: slot.trackId, index: piece.index, objectKey: key, sizeBytes: piece.sizeBytes });
    const run = (async () => {
      const path = await this.deps.cache(await this.entryFor(slot, key), false).catch(() => null);
      if (!path) {
        this.failedAt.set(key, this.deps.now());
        this.deps.log("piece download failed, retrying later", { trackId: slot.trackId, index: piece.index, retryMs: PIECE_RETRY_MS });
        return;
      }
      this.failedAt.delete(key);
      this.paths.set(key, path);
      this.deps.log("piece downloaded", { trackId: slot.trackId, index: piece.index, path, elapsedMs: this.deps.now() - startedAt });
      if (!this.stopped) void this.tick();
    })().finally(() => this.downloads.delete(key));
    this.downloads.set(key, run);
  }

  private async entryFor(slot: SubtitlePieceSlot, objectKey: string): Promise<PieceCacheEntry> {
    return { url: await this.deps.objectUrl(objectKey), title: slot.title, lang: slot.lang, format: slot.pieces.format };
  }
}
