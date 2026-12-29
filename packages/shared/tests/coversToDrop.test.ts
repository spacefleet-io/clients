/**
 * @test-id PARROT-CORE-COVER-KEEP-001
 * @level unit
 * @req PAR-COPY-01[parrot]
 * @why Chris 2026-11-16: the local copy of the vault's pictures is bounded by bytes. The desktop and the phone keep
 *   covers on disk across restarts; without a bound that folder grows with every album ever shown. This is the one
 *   rule both use to choose what goes: the least recently shown covers first, never the one just kept.
 * @covers packages/shared/src/coverPicture.ts
 */
import { describe, expect, it } from "vitest";
import { COVER_KEEP_BYTES, coversToDrop } from "../src/coverPicture";

describe("PARROT-CORE-COVER-KEEP-001 the kept covers' byte bound", () => {
  const log = (phase: string, detail: unknown) => console.info(`[PARROT-CORE-COVER-KEEP-001] phase=${phase}`, JSON.stringify(detail));

  it("drops the least recently shown covers until the rest fit, never the one just kept", () => {
    const kept = [
      { name: "new", size: 40, usedAt: 50 },
      { name: "old", size: 30, usedAt: 10 },
      { name: "mid", size: 30, usedAt: 30 },
      { name: "fresh", size: 20, usedAt: 40 },
    ];
    log("arrange", { kept, maxBytes: 70 });
    const drop = coversToDrop(kept, 70, "new");
    log("assert", { drop });
    expect(drop).toEqual(["old", "mid"]);
    expect(coversToDrop(kept, 1_000)).toEqual([]);
    // The cover just kept stays even when it alone is over the bound.
    expect(coversToDrop([{ name: "huge", size: 500, usedAt: 1 }, { name: "a", size: 1, usedAt: 2 }], 100, "huge")).toEqual(["a"]);
  });

  it("sets a bound per device", () => {
    log("bounds", COVER_KEEP_BYTES);
    expect(COVER_KEEP_BYTES.desktop).toBeGreaterThan(COVER_KEEP_BYTES.phone);
    expect(COVER_KEEP_BYTES.phone).toBeGreaterThanOrEqual(50 * 1024 * 1024);
  });
});
