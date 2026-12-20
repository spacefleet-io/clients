import { planSubtitlePieces, type SubtitlePiece } from "@space/shared/subtitlePieces";
import type { SubtitleTrack } from "./types";

/** The native calls the follower needs (a subset of `MpvControl`; a fake in tests). */
export type SubtitleFollowerPlayer = {
  addSubtitle: (url: string, language: string | null, title: string | null) => Promise<unknown>;
  addSubtitlePiece: (url: string, language: string | null, title: string | null, select: boolean) => Promise<number>;
  removeSubtitle: (id: number) => Promise<unknown>;
  removeAllSubtitles: () => Promise<unknown>;
  setSubtitleTrack: (id: number) => Promise<unknown>;
  getTimePos: () => Promise<number>;
};

/** How long a piece that failed to load waits before the follower asks for it again. */
export const PIECE_RETRY_MS = 10_000;

type Showing = {
  sub: SubtitleTrack;
  url: string;
  /** Where the pieces live (`url` without the whole file's key); `null` when the whole file is loaded. */
  pieceBase: string | null;
};

const log = (event: string, payload: Record<string, unknown>): void => {
  console.info(`[subtitle-pieces] ${event}`, JSON.stringify(payload));
};

/**
 * Keeps the shown subtitle in mpv (PLAY-TRACK-07). A track with 5-minute pieces (PLAY-TRACK-10) loads only the piece
 * for the current moment and the next one, each as its own mpv track; as playback moves on (`follow`), the next piece
 * is loaded and shown in turn and the pieces already passed are dropped. After a seek, the subtitle shows once its
 * piece arrives. A track without pieces (offline, an older library) and an OCR twin (a small SRT of its own,
 * PLAY-TRACK-05) load as one whole file. Every call runs in order on one queue, so a pick, a quality switch and the
 * playback clock never interleave their native calls.
 */
export class SubtitlePieceFollower {
  private chain: Promise<void> = Promise.resolve();
  private current: Showing | null = null;
  /** Piece index → mpv track id, for the pieces mpv holds now. */
  private readonly held = new Map<number, number>();
  /** Piece index → when it last failed to load. */
  private readonly failedAt = new Map<number, number>();
  private shown: number | null = null;
  /** Set by `forget` until the next `show` / `clear`: mpv is loading a new file and holds none of the pieces. */
  private paused = false;
  private followQueued = false;
  private latestSeconds = 0;

  constructor(
    private readonly player: SubtitleFollowerPlayer,
    // Test seam: the retry backoff reads the clock, and committed tests never wait on real time.
    private readonly now: () => number = Date.now,
  ) {}

  /** The subtitle the player shows, or `null` for Off. Kept across `forget`, so a quality switch can put it back. */
  active(): SubtitleTrack | null {
    return this.current?.sub ?? null;
  }

  /**
   * Shows `sub`, loaded from `url` (its whole file on the loopback proxy). Rejects when the piece (or file) for the
   * current moment cannot load, leaving nothing of it loaded, so the caller can say so (PLAY-TRACK-06).
   */
  show(sub: SubtitleTrack, url: string): Promise<void> {
    return this.enqueue(async () => {
      this.paused = false;
      await this.dropHeld("replaced");
      this.current = null;
      this.failedAt.clear();
      const pieceBase = pieceBaseFor(sub, url);
      const pieces = sub.pieces;
      if (!pieceBase || !pieces || pieces.pieces.length === 0) {
        await this.player.addSubtitle(url, sub.language ?? null, sub.label ?? null);
        this.current = { sub, url, pieceBase: null };
        log("show.whole", { id: sub.id, url, pieces: pieces?.pieces.length ?? 0 });
        return;
      }
      const seconds = await this.player.getTimePos().catch(() => 0);
      const plan = planSubtitlePieces(pieces, [], seconds);
      for (const piece of plan.add) {
        const select = piece.index === plan.show;
        try {
          await this.addPiece(sub, pieceBase, piece, select);
        } catch (e) {
          if (select) {
            await this.dropHeld("show_failed");
            throw e;
          }
          this.pieceFailed(sub, piece, e);
        }
      }
      this.current = { sub, url, pieceBase };
      log("show.pieces", { id: sub.id, seconds, shown: this.shown, held: [...this.held.keys()], total: pieces.pieces.length });
    });
  }

  /** Removes every subtitle from mpv (Off). The follower forgets the track even when mpv refuses. */
  clear(): Promise<void> {
    return this.enqueue(async () => {
      this.paused = false;
      try {
        await this.player.removeAllSubtitles();
      } finally {
        this.current = null;
        this.held.clear();
        this.failedAt.clear();
        this.shown = null;
      }
      log("clear", {});
    });
  }

  /** Moves the pieces along with playback: call it with every position the player reports. */
  follow(seconds: number): void {
    this.latestSeconds = seconds;
    if (this.followQueued || !this.needsWork(seconds)) return;
    this.followQueued = true;
    void this.enqueue(async () => {
      this.followQueued = false;
      await this.step(this.latestSeconds);
    }).catch((e) => log("follow.failed", { error: String(e) }));
  }

  /** mpv replaced its file (`loadfile replace`) and dropped every external track; `active()` stays for the restore. */
  forget(): void {
    this.held.clear();
    this.failedAt.clear();
    this.shown = null;
    this.paused = true;
    log("forget", { id: this.current?.sub.id ?? null });
  }

  /** A new playback session: nothing is shown. */
  reset(): void {
    this.current = null;
    this.held.clear();
    this.failedAt.clear();
    this.shown = null;
    this.paused = false;
  }

  private enqueue(op: () => Promise<void>): Promise<void> {
    const run = this.chain.then(op);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private needsWork(seconds: number): boolean {
    const pieces = this.current?.pieceBase ? this.current.sub.pieces : null;
    if (!pieces || this.paused) return false;
    const plan = planSubtitlePieces(pieces, this.held.keys(), seconds);
    if (plan.drop.length > 0) return true;
    if (plan.show !== null && plan.show !== this.shown && this.held.has(plan.show)) return true;
    return plan.add.some((piece) => this.mayLoad(piece.index));
  }

  private mayLoad(index: number): boolean {
    const failed = this.failedAt.get(index);
    return failed === undefined || this.now() - failed >= PIECE_RETRY_MS;
  }

  private async step(seconds: number): Promise<void> {
    const current = this.current;
    const pieces = current?.pieceBase ? current.sub.pieces : null;
    if (!current?.pieceBase || !pieces || this.paused) return;
    const plan = planSubtitlePieces(pieces, this.held.keys(), seconds);
    const added: number[] = [];
    for (const piece of plan.add) {
      if (!this.mayLoad(piece.index)) continue;
      try {
        await this.addPiece(current.sub, current.pieceBase, piece, piece.index === plan.show);
        added.push(piece.index);
      } catch (e) {
        this.pieceFailed(current.sub, piece, e);
      }
    }
    const showId = plan.show === null ? undefined : this.held.get(plan.show);
    if (plan.show !== null && plan.show !== this.shown && showId !== undefined) {
      await this.player.setSubtitleTrack(showId);
      this.shown = plan.show;
    }
    for (const index of plan.drop) {
      const id = this.held.get(index);
      this.held.delete(index);
      if (this.shown === index) this.shown = null;
      if (id === undefined) continue;
      await this.player.removeSubtitle(id).catch((e) => log("piece.remove_failed", { index, id, error: String(e) }));
    }
    log("follow", { id: current.sub.id, seconds, added, shown: this.shown, dropped: plan.drop, held: [...this.held.keys()] });
  }

  private async addPiece(sub: SubtitleTrack, pieceBase: string, piece: SubtitlePiece, select: boolean): Promise<void> {
    const url = `${pieceBase}/${encodeURIComponent(piece.objectKey)}`;
    const id = await this.player.addSubtitlePiece(url, sub.language ?? null, sub.label ?? null, select);
    this.held.set(piece.index, id);
    this.failedAt.delete(piece.index);
    if (select) this.shown = piece.index;
    log("piece.added", { id: sub.id, index: piece.index, mpvId: id, select });
  }

  private pieceFailed(sub: SubtitleTrack, piece: SubtitlePiece, e: unknown): void {
    this.failedAt.set(piece.index, this.now());
    const code = (e as { code?: unknown } | null)?.code;
    console.warn(
      "[subtitle-pieces] piece.load_failed",
      JSON.stringify({ id: sub.id, index: piece.index, code: code ?? null, retryMs: PIECE_RETRY_MS, error: String(e) }),
    );
  }

  private async dropHeld(reason: string): Promise<void> {
    const ids = [...this.held.values()];
    this.held.clear();
    this.shown = null;
    for (const id of ids) {
      await this.player.removeSubtitle(id).catch((e) => log("piece.remove_failed", { id, reason, error: String(e) }));
    }
  }
}

/**
 * Where `sub`'s pieces live: `url` without the whole file's key, when `url` is that file (`/playback/object/<key>`).
 * Any other URL (an OCR twin's SRT) has no pieces of its own and loads whole.
 */
const pieceBaseFor = (sub: SubtitleTrack, url: string): string | null => {
  if (!sub.pieces) return null;
  const suffix = `/${encodeURIComponent(sub.url)}`;
  return url.endsWith(suffix) ? url.slice(0, -suffix.length) : null;
};
