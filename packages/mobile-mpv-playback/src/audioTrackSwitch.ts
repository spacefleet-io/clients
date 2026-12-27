import { trackSwitchSeeksBeforeStart } from "@space/mpv-protocol/commands";
import type { MpvControl } from "./MpvControl";
import type { PlaybackSnapshot } from "./types";

const POLL_MS = 200;
/** mpv's cache end is the last packet read, a little before the film's duration. */
const READ_TO_END_MARGIN_S = 1;

/**
 * Every audio switch of a playing film goes through here (PLAY-TRACK-14): a pick made before
 * `MPV_TRACK_SWITCH_SAFE_SECONDS` waits for that position, and only the newest pick is applied. Paused before it, the
 * switch waits for playback to resume or for a seek past it.
 */
export class AudioTrackSwitch {
  private newest = 0;

  constructor(private readonly player: Pick<typeof MpvControl, "getTimePos" | "getPlaybackSnapshot" | "setAudioTrack" | "seekRelative">) {}

  /** Returns at once: the menu closes and the subtitle loads while the switch waits. */
  pick(aid: number): void {
    void this.apply(aid, ++this.newest);
  }

  /** The player closed or another file starts: a held pick belongs to the previous one. */
  cancel(): void {
    this.newest++;
  }

  private async apply(aid: number, pick: number): Promise<void> {
    let held = false;
    for (;;) {
      // An unreadable position (no file loaded, a quality switch in flight) is not safe either.
      const [position, before] = await Promise.all([
        this.player.getTimePos().catch(() => null),
        this.player.getPlaybackSnapshot().catch(() => null),
      ]);
      if (pick !== this.newest) {
        console.info("[audio-switch] dropped", JSON.stringify({ aid, position }));
        return;
      }
      if (!trackSwitchSeeksBeforeStart(position)) {
        console.info("[audio-switch] applied", JSON.stringify({ aid, position, held }));
        await this.set(aid, before).catch((err: unknown) => console.error("[audio-switch] failed", JSON.stringify({ aid, error: String(err) })));
        return;
      }
      if (!held) console.info("[audio-switch] held", JSON.stringify({ aid, position }));
      held = true;
      // Executor form: the app's runtime code does not rely on `Promise.withResolvers` under Hermes.
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  /**
   * Once mpv has read the film to its end, a plain switch can stall playback for good; a seek to the same place makes
   * it read again (#8181, the mpv cause is at `switchAudioTrack` in `@space/mpv-protocol`).
   */
  private async set(aid: number, before: PlaybackSnapshot | null): Promise<void> {
    await this.player.setAudioTrack(aid);
    if (!before || before.eof || before.duration <= 0 || before.cacheEnd < before.duration - READ_TO_END_MARGIN_S) return;
    console.info("[audio-switch] film read to its end, seeking in place", JSON.stringify({ aid, position: before.position, cacheEnd: before.cacheEnd, duration: before.duration }));
    await this.player.seekRelative(0, "relative+exact");
  }
}
