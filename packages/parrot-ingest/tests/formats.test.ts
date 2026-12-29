/**
 * @test-id PARROT-INGEST-FORMATS-001
 * @level unit
 * @why PAR-UP-01: Parrot imports audio files only; covers, booklets, logs, cue sheets and lyrics in a ripped
 *      album folder must never be uploaded.
 * @covers packages/parrot-ingest/src/audioFormats.ts
 */
import { describe, expect, it } from "bun:test";
import { isParrotAudioFile, PARROT_AUDIO_FORMATS, parrotAudioFormatFor } from "../src/audioFormats";
import { testLog } from "./helpers";

const log = testLog("PARROT-INGEST-FORMATS-001");

describe("parrot audio formats", () => {
  it("maps each supported extension to its codec, case-insensitively", () => {
    log("supported extensions", Object.keys(PARROT_AUDIO_FORMATS));
    expect(parrotAudioFormatFor("/music/a.mp3")).toEqual({ codec: "mp3", container: "mp3", mime: "audio/mpeg", lossless: false });
    expect(parrotAudioFormatFor("/music/B.FLAC")).toEqual({ codec: "flac", container: "flac", mime: "audio/flac", lossless: true });
    expect(parrotAudioFormatFor("x.M4a")?.codec).toBe("aac");
    expect(parrotAudioFormatFor("x.opus")).toEqual({ codec: "opus", container: "ogg", mime: "audio/ogg", lossless: false });
    expect(parrotAudioFormatFor("x.wav")?.lossless).toBe(true);
    for (const ext of Object.keys(PARROT_AUDIO_FORMATS)) {
      const format = parrotAudioFormatFor(`song${ext}`);
      log(`format for ${ext}`, format);
      expect(format).not.toBeNull();
      expect(format!.mime.startsWith("audio/")).toBe(true);
    }
  });

  it("rejects everything that is not an importable audio file", () => {
    const rejected = ["cover.jpg", "folder.png", "booklet.pdf", "eac.log", "album.cue", "song.lrc", "notes.txt", "song.alac", "song.aiff", "song.wma", "mp3", "noext", "song.mp3.part"];
    for (const name of rejected) {
      log(`isParrotAudioFile(${name})`, isParrotAudioFile(name));
      expect(isParrotAudioFile(name)).toBe(false);
      expect(parrotAudioFormatFor(name)).toBeNull();
    }
  });
});
