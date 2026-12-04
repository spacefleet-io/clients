/**
 * PAR-PLAY-12 on the desktop: when the network comes back, the song that could not load offline loads once more by
 * itself, once the network really carries traffic.
 *
 * The window's `online` event only says a link is up; the route, DNS or captive portal may follow seconds or minutes
 * later, and a retry at `online` then fails again. So `back()` probes the API (backing off) for up to
 * `NETWORK_RETURN_BOUND_MS`, and the first success retries the waiting song. A song whose offline load is still
 * pending at that moment is retried when it fails (`songFailed()`). One retry per return, so a song that keeps failing
 * never loops.
 */

/** How long after the window's `online` the API is probed before giving up (about 2 minutes, Main 2026-12-04). */
export const NETWORK_RETURN_BOUND_MS = 120_000;
/** The delays before each probe; the last one repeats until the bound. */
export const NETWORK_RETURN_DELAYS_MS: readonly number[] = [0, 1_000, 2_000, 4_000, 8_000, 15_000];

export type ParrotNetworkReturnOptions = {
  /** True when the API answers (e.g. its `/health`); a rejection counts as false. */
  probe: () => Promise<boolean>;
  /** Loads the waiting song again; false when there is nothing to retry (no failed song, or paused). */
  retry: () => boolean;
  log?: (line: string) => void;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
  boundMs?: number;
  delaysMs?: readonly number[];
};

export class ParrotNetworkReturn {
  private readonly options: ParrotNetworkReturnOptions;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly now: () => number;
  private readonly boundMs: number;
  private readonly delaysMs: readonly number[];
  /** Bumped by every `back()` and `stop()`: a probe answering for an older return is ignored. */
  private generation = 0;
  private startedAt: number | null = null;
  private usable = false;
  private spent = false;
  private timer: unknown = null;

  constructor(options: ParrotNetworkReturnOptions) {
    this.options = options;
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.now = options.now ?? Date.now;
    this.boundMs = options.boundMs ?? NETWORK_RETURN_BOUND_MS;
    this.delaysMs = options.delaysMs ?? NETWORK_RETURN_DELAYS_MS;
  }

  /** The window says the network is back: probe until it really works, then retry the waiting song once. */
  back(): void {
    this.cancel();
    this.generation++;
    this.startedAt = this.now();
    this.usable = false;
    this.spent = false;
    this.schedule(0);
  }

  /** The current song failed to load: retry it if this return already found the network usable. */
  songFailed(): void {
    if (!this.usable || this.spent || this.startedAt === null) return;
    if (this.now() - this.startedAt > this.boundMs) return;
    const generation = this.generation;
    // Deferred: the engine is still inside its own failure handling when it reports the error.
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (generation === this.generation) this.attempt("the song failed after the network was back");
    }, 0);
  }

  stop(): void {
    this.cancel();
    this.generation++;
    this.startedAt = null;
    this.usable = false;
  }

  private cancel(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private schedule(index: number): void {
    const delay = this.delaysMs[Math.min(index, this.delaysMs.length - 1)] ?? 0;
    const elapsed = this.now() - (this.startedAt ?? this.now());
    if (elapsed + delay > this.boundMs) {
      this.options.log?.(`[network-return] network not usable ${Math.round(elapsed / 1000)} s after it came back: giving up`);
      return;
    }
    const generation = this.generation;
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.probe(generation, index);
    }, delay);
  }

  private async probe(generation: number, index: number): Promise<void> {
    // A probe that throws or rejects (no answer, no bridge) counts as the network not usable yet.
    const ok = await Promise.resolve()
      .then(() => this.options.probe())
      .catch(() => false);
    if (generation !== this.generation) return;
    if (!ok) {
      this.schedule(index + 1);
      return;
    }
    this.usable = true;
    const elapsed = this.now() - (this.startedAt ?? this.now());
    this.options.log?.(`[network-return] network usable ${elapsed} ms after it came back`);
    this.attempt("the network is usable");
  }

  private attempt(why: string): void {
    if (this.spent) return;
    const retried = this.options.retry();
    if (retried) this.spent = true;
    this.options.log?.(`[network-return] ${why}: ${retried ? "the song loads again" : "no song waiting to retry"}`);
  }
}
