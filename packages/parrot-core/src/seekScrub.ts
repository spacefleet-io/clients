/**
 * Press-and-drag on a seek bar (PAR-PLAY-13), shared by the desktop and web player's waveform (`ParrotWaveSeek` in
 * `packages/ui/src/parrot/components.tsx`) and the phone's (`WaveSeek` in `apps/parrot/mobile/src/screens/art.tsx`).
 *
 * A press starts a drag at the pressed spot; while it is held the bar and the time follow the pointer, and the player
 * is not asked to seek. Letting go seeks once, to where the pointer was let go (a plain click is a press and a release
 * in the same spot, so it seeks there). A cancelled drag (the system took the pointer away) seeks nowhere and the bar
 * goes back to the playing position. After a release the bar keeps showing the chosen spot until the player reports
 * a position near it, or SEEK_SETTLE_MS has passed, so it never flicks back to the old position for a tick.
 */

/** How long after a release the bar may show the chosen spot while the player has not caught up yet. */
export const SEEK_SETTLE_MS = 1500;
/** How close (as a share of the song) the reported position must come to the chosen spot to count as arrived. */
export const SEEK_SETTLE_TOLERANCE = 0.01;

export const clampSeekFraction = (fraction: number): number => (Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0);

/** The share of the bar at `x` (pixels from the bar's left edge), or null while the bar has no width yet. */
export const seekFractionAt = (x: number, width: number): number | null => (width > 0 && Number.isFinite(x) ? clampSeekFraction(x / width) : null);

export type SeekScrubOptions = {
  /** Asked once per release, with the share of the song to play from. */
  onSeek: (fraction: number) => void;
  /** Called whenever what the bar shows changes (so the screen draws again). */
  onChange: () => void;
  now?: () => number;
  log?: (event: string, detail: Record<string, unknown>) => void;
};

export class SeekScrub {
  private dragging: number | null = null;
  private pressedAt: number | null = null;
  private moves = 0;
  private target: { fraction: number; since: number } | null = null;
  private readonly now: () => number;

  constructor(private readonly options: SeekScrubOptions) {
    this.now = options.now ?? Date.now;
  }

  /** True while a press is held. */
  get active(): boolean {
    return this.dragging !== null;
  }

  /** The spot a release just asked for, while the player has not reached it yet (null otherwise). */
  get settling(): number | null {
    return this.target?.fraction ?? null;
  }

  press(fraction: number): void {
    this.dragging = clampSeekFraction(fraction);
    this.pressedAt = this.dragging;
    this.moves = 0;
    this.target = null;
    this.log("press", { fraction: this.dragging });
    this.options.onChange();
  }

  move(fraction: number): void {
    if (this.dragging === null) return;
    const next = clampSeekFraction(fraction);
    this.moves += 1;
    if (next === this.dragging) return;
    this.dragging = next;
    this.options.onChange();
  }

  /** Ends the drag and seeks once, to `fraction` (the release spot) or else to the last spot the drag reached. */
  release(fraction?: number | null): boolean {
    if (this.dragging === null) return false;
    const at = fraction == null ? this.dragging : clampSeekFraction(fraction);
    this.log("release", { fraction: at, pressedAt: this.pressedAt, moves: this.moves });
    this.dragging = null;
    this.target = { fraction: at, since: this.now() };
    this.options.onSeek(at);
    this.options.onChange();
    return true;
  }

  /** Ends the drag without seeking: the bar goes back to the playing position. */
  cancel(reason: string): boolean {
    if (this.dragging === null) return false;
    this.log("cancel", { reason, abandoned: this.dragging, pressedAt: this.pressedAt, moves: this.moves });
    this.dragging = null;
    this.target = null;
    this.options.onChange();
    return true;
  }

  /** A seek made another way (keyboard, TalkBack): forget a release still settling so it cannot hold the bar. */
  forget(): void {
    if (!this.target) return;
    this.log("forget", { target: this.target.fraction });
    this.target = null;
    this.options.onChange();
  }

  /**
   * The bar moved on to another song, or went away mid-drag (its up or cancel will never come): drop the drag without
   * seeking and any release still settling, so the next song's bar shows its own position.
   */
  reset(reason: string): void {
    if (this.dragging === null && !this.target) return;
    this.log("reset", { reason, abandoned: this.dragging, settling: this.target?.fraction ?? null });
    this.dragging = null;
    this.target = null;
    this.options.onChange();
  }

  /** What the bar shows when the player reports `progress`: the drag, a release still settling, else `progress`. */
  shown(progress: number): number {
    const playing = clampSeekFraction(progress);
    if (this.dragging !== null) return this.dragging;
    if (this.target) {
      const waited = this.now() - this.target.since;
      if (Math.abs(playing - this.target.fraction) <= SEEK_SETTLE_TOLERANCE || waited >= SEEK_SETTLE_MS) {
        this.log("settled", { target: this.target.fraction, progress: playing, waitedMs: waited });
        this.target = null;
      } else return this.target.fraction;
    }
    return playing;
  }

  private log(event: string, detail: Record<string, unknown>): void {
    this.options.log?.(event, detail);
  }
}
