// PAR-PLAY-17 (agent reading, approved by Main 2026-12-17, incident #6902): a song restored at app start took 10 s to
// sound while the phone's library save upload shared its link. The app's own background transfers wait while a song
// waits for its first sound, and go once it sounds, once the start is abandoned, or after 15 s.
/**
 * @test-id PARROT-CORE-SONG-START-HOLD-001
 * @level unit
 * @req PAR-PLAY-17[parrot-tv]
 */
import { describe, expect, it } from "bun:test";
import { createSongStartHold, SONG_START_HOLD_MAX_MS, type SongStartHold } from "../src/songStartHold";

const SUITE = "[PARROT-CORE-SONG-START-HOLD-001]";

/** A hand-turned clock: `advance` fires the timers that fall due. */
const setup = () => {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const lines: string[] = [];
  const hold = createSongStartHold({
    now: () => now,
    timers: {
      set: (run, ms) => {
        const id = nextId++;
        timers.set(id, { at: now + ms, run });
        return id;
      },
      clear: (id) => void timers.delete(id as number),
    },
    log: (line) => {
      lines.push(line);
      console.info(SUITE, line);
    },
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at > now) continue;
      timers.delete(id);
      timer.run();
    }
  };
  return { hold, lines, advance };
};

/** Lets already-settled promises run their callbacks (no clock involved). */
const flush = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

/** A library save's transfer: records when it got to go. */
const transfer = (hold: SongStartHold, what: string, went: string[]) => hold.whenFree(what).then(() => void went.push(what));

describe("Song start hold (PAR-PLAY-17)", () => {
  it("lets a transfer go at once when no song waits to sound", async () => {
    const t = setup();
    const went: string[] = [];
    await transfer(t.hold, "library_chunk", went);
    expect(went).toEqual(["library_chunk"]);
    expect(t.lines.filter((line) => line.includes("transfer_held"))).toEqual([]);
  });

  it("a song start with a concurrent library save does not wait on it: the save waits until the song sounds", async () => {
    const t = setup();
    const went: string[] = [];
    t.hold.waiting(true);
    expect(t.hold.holding).toBe(true);
    const save = [transfer(t.hold, "library_chunk", went), transfer(t.hold, "cover_copy", went)];
    t.advance(4_000);
    await flush();
    expect(went).toEqual([]);
    t.hold.waiting(false, "sounded");
    await Promise.all(save);
    expect(went).toEqual(["library_chunk", "cover_copy"]);
    expect(t.hold.holding).toBe(false);
    expect(t.lines.some((line) => line.startsWith("song_start_hold.released") && line.includes('"reason":"sounded"') && line.includes('"heldMs":4000') && line.includes('"transfers":2'))).toBe(true);
  });

  it("lets the save go when the start is abandoned", async () => {
    const t = setup();
    const went: string[] = [];
    t.hold.waiting(true);
    const save = transfer(t.hold, "library_chunk", went);
    t.advance(1_000);
    t.hold.waiting(false, "abandoned");
    await save;
    expect(went).toEqual(["library_chunk"]);
  });

  it("lets the save go after the cap when the song never sounds, and holds nothing more until the next start", async () => {
    const t = setup();
    const went: string[] = [];
    t.hold.waiting(true);
    const save = transfer(t.hold, "library_chunk", went);
    t.advance(SONG_START_HOLD_MAX_MS - 1);
    await flush();
    expect(went).toEqual([]);
    t.advance(1);
    await save;
    expect(went).toEqual(["library_chunk"]);
    // The same start still waiting does not hold again.
    t.hold.waiting(true);
    expect(t.hold.holding).toBe(false);
    await transfer(t.hold, "cover_copy", went);
    expect(went).toEqual(["library_chunk", "cover_copy"]);
    // The next start holds again.
    t.hold.waiting(false, "sounded");
    t.hold.waiting(true);
    expect(t.hold.holding).toBe(true);
    // One release line for the capped start: the later "sounded" does not log it twice.
    expect(t.lines.filter((line) => line.startsWith("song_start_hold.released"))).toEqual([
      'song_start_hold.released {"reason":"cap","heldMs":15000,"transfers":1}',
    ]);
  });

  it("logs how long a start held even when nothing had to wait, so a slow start shows in the trail", () => {
    const t = setup();
    t.hold.waiting(true);
    t.advance(1_300);
    t.hold.waiting(false, "sounded");
    expect(t.lines).toContain('song_start_hold.released {"reason":"sounded","heldMs":1300,"transfers":0}');
  });
});
