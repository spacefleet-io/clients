/**
 * @req INGS-EDIT-04
 *
 * The Keep mine / Replace table: the stored version beside the dropped file, from real data only. A value that cannot
 * be read is unknown, and only a better value against a known one is marked.
 */
import { describe, expect, it } from "vitest";
import { compareVersions, formatImportLength, readSourceKind } from "@/components/fileIngestionVersionCompare";

describe("compareVersions", () => {
  it("marks the dropped side better on picture and source, never on size, and counts the points", () => {
    const rows = compareVersions(
      { codec: "h264", bitrateKbps: 8000, sizeBytes: 6.4e9, fileName: "Arrival 1080p WEB-DL.mkv" },
      { codec: "hevc", sizeBytes: 7.1e9, durationSeconds: 6960, hdr: "HDR10", audioChannels: 6, fileName: "Arrival 1080p BluRay.mkv" }
    );
    expect(rows.picture).toEqual({ stored: { codec: "standard", mbps: 8 }, dropped: { codec: "sharper", mbps: 8.2 }, droppedBetter: true });
    expect(rows.hdr).toEqual({ stored: null, dropped: "HDR10", droppedBetter: false });
    expect(rows.audio).toEqual({ stored: null, dropped: 6, droppedBetter: false });
    expect(rows.size.droppedBetter).toBe(false);
    expect(rows.source).toEqual({ stored: "web-dl", dropped: "bluray", droppedBetter: true });
    expect(rows.betterCount).toBe(2);
  });

  it("with the same codec, a higher bitrate is better; an unknown stored value marks nothing", () => {
    const same = compareVersions(
      { codec: "hevc", bitrateKbps: 4000, sizeBytes: 1e9, fileName: "a.mkv" },
      { codec: "hevc", sizeBytes: 2e9, durationSeconds: 2000, hdr: null, audioChannels: 2, fileName: "b.mkv" }
    );
    expect(same.picture.droppedBetter).toBe(true);
    expect(same.source).toEqual({ stored: null, dropped: null, droppedBetter: false });

    const unknown = compareVersions(
      { codec: "", bitrateKbps: null, sizeBytes: null, fileName: "a.mkv" },
      { codec: "av1", sizeBytes: 2e9, durationSeconds: null, hdr: null, audioChannels: null, fileName: "a.REMUX.mkv" }
    );
    expect(unknown.picture).toEqual({ stored: null, dropped: { codec: "sharper", mbps: null }, droppedBetter: false });
    expect(unknown.source.droppedBetter).toBe(false);
    expect(unknown.betterCount).toBe(0);
  });

  it("a lower stored codec with a higher dropped one wins whatever the bitrate", () => {
    const rows = compareVersions(
      { codec: "h264", bitrateKbps: 20000, sizeBytes: 1e9, fileName: "a.mkv" },
      { codec: "av1", sizeBytes: 1e9, durationSeconds: 7200, hdr: null, audioChannels: null, fileName: "b.mkv" }
    );
    expect(rows.picture.droppedBetter).toBe(true);
  });
});

describe("readSourceKind", () => {
  it("reads the source from the file name, remux before Blu-ray", () => {
    expect(readSourceKind("Film.2160p.UHD.BluRay.REMUX.mkv")).toBe("remux");
    expect(readSourceKind("Film 1080p Blu-ray.mkv")).toBe("bluray");
    expect(readSourceKind("Film.WEB.DL.mkv")).toBe("web-dl");
    expect(readSourceKind("Film.HDTV.mkv")).toBe("hdtv");
    expect(readSourceKind("Film.DVD.mkv")).toBe("dvd");
    expect(readSourceKind("Film.mkv")).toBeNull();
  });
});

describe("formatImportLength", () => {
  it("writes hours and minutes, minutes alone under an hour", () => {
    expect(formatImportLength(6720)).toBe("1 h 52 min");
    expect(formatImportLength(3120)).toBe("52 min");
    expect(formatImportLength(7200)).toBe("2 h 0 min");
  });
});
