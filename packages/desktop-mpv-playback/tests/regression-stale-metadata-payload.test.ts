/**
 * @test-id MPV-SUBLATE-002
 * @level unit
 * @bugfix @regression-proof
 * @why desktop-e2e 0.1.182 (playback-subtitle-get-episode, E02): the launch built its metadata payload before mpv
 *   spawned, while the French sidecar was still downloading (0 subtitles, a late fill pending). After launch the
 *   skip-marker re-send built a newer payload with the sidecar on disk (1 of 2 subtitles selected), which cancelled
 *   the late fill, and sent it. Then the launch sent its older payload last: sf.lua replaced the list with an empty one,
 *   and mpv ended with no subtitle while the app showed French on. A payload older than one built since must never be
 *   the last word: its send carries the newest payload instead (PLAY-TRACK-07).
 */
import { describe, expect, it } from "vitest";
import { createLatestMetadataPayload } from "../src/latestMetadataPayload";

type Payload = { name: string; subtitles: string[] };

describe("latest metadata payload (stale launch payload sent after a newer one)", () => {
  it("the launch's older payload, sent last, is replaced by the newer one built since", () => {
    const latest = createLatestMetadataPayload<Payload>();
    const launch = { name: "launch", subtitles: [] };
    latest.built(latest.begin(), launch);
    const markers = { name: "skip-markers", subtitles: ["en", "fr"] };
    latest.built(latest.begin(), markers);

    const sentFirst = latest.resolve(markers);
    const sentLast = latest.resolve(launch);
    console.info(`[stale-metadata] sentFirst=${sentFirst.name} sentLast=${sentLast.name} subtitles=${sentLast.subtitles.length}`);
    expect(sentFirst).toBe(markers);
    expect(sentLast).toBe(markers);
    expect(sentLast.subtitles).toEqual(["en", "fr"]);
  });

  it("orders by when a build began, not when it finished", () => {
    const latest = createLatestMetadataPayload<Payload>();
    const olderTicket = latest.begin();
    const newerTicket = latest.begin();
    const newer = { name: "newer", subtitles: ["fr"] };
    latest.built(newerTicket, newer);
    // The older build (a slow subtitle cache lookup) finishes last: it is still the older payload.
    const older = { name: "older", subtitles: [] };
    latest.built(olderTicket, older);
    console.info(`[stale-metadata] resolve(older)=${latest.resolve(older).name} resolve(newer)=${latest.resolve(newer).name}`);
    expect(latest.resolve(older)).toBe(newer);
    expect(latest.resolve(newer)).toBe(newer);
  });

  it("sends the newest payload as is, and a payload it never saw built as is", () => {
    const latest = createLatestMetadataPayload<Payload>();
    const only = { name: "only", subtitles: ["fr"] };
    latest.built(latest.begin(), only);
    const foreign = { name: "foreign", subtitles: [] };
    expect(latest.resolve(only)).toBe(only);
    expect(latest.resolve(foreign)).toBe(foreign);
  });
});
