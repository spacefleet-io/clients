import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { OpusCopyUnsupportedError, withOpusCopy } from "../src/opusCopy";

const native = vi.hoisted(() => ({ encode: vi.fn(), cancel: vi.fn(async () => undefined), discard: vi.fn(async () => undefined) }));
vi.mock("react-native", () => ({ NativeModules: { OpusCopy: native } }));

const copy = { uri: "file:///cache/opus-copies/a.opus", sizeBytes: 10, samples: 960 };
const request = { uri: "file:///song.mp3", tagsBase64: "", bitrateKbps: 64 };
const nativeError = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => vi.clearAllMocks());

/** @req PAR-FMT-02[parrot] The light copy a phone makes. */
describe("the Opus copy of a song on the phone", () => {
  test("the copy is deleted when its use fails", async () => {
    native.encode.mockResolvedValue(copy);
    const upload = withOpusCopy(request, new AbortController().signal, async () => Promise.reject(new Error("offline")));
    await expect(upload).rejects.toThrow("offline");
    expect(native.discard).toHaveBeenCalledWith(copy.uri);
  });

  test("a song this phone cannot copy is told apart from a file that may be readable later", async () => {
    const signal = new AbortController().signal;
    native.encode.mockRejectedValueOnce(nativeError("opus_copy_unsupported"));
    await expect(withOpusCopy(request, signal, async () => 1)).rejects.toBeInstanceOf(OpusCopyUnsupportedError);
    native.encode.mockRejectedValueOnce(nativeError("opus_copy_io"));
    await expect(withOpusCopy(request, signal, async () => 1)).rejects.not.toBeInstanceOf(OpusCopyUnsupportedError);
  });

  test("stopping cancels the song being made and reports the stop", async () => {
    const running = Promise.withResolvers<typeof copy>();
    native.encode.mockReturnValue(running.promise);
    const stop = new AbortController();
    const made = withOpusCopy(request, stop.signal, async () => 1);
    stop.abort();
    expect(native.cancel).toHaveBeenCalledWith(native.encode.mock.calls[0]?.[0]);
    running.reject(nativeError("opus_copy_cancelled"));
    await expect(made).rejects.toMatchObject({ name: "AbortError" });
  });

  test("Android and iPhone have the methods and send the fields the JS reads", () => {
    const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf-8");
    const kotlin = read("android/src/main/java/com/spacefleet/audioplayback/OpusCopyModule.kt");
    const objc = read("ios/AudioPlayback/OpusCopyModule.m");
    const swift = read("ios/AudioPlayback/OpusCopyModule.swift");
    expect(kotlin).toContain('const val NAME = "OpusCopy"');
    expect(objc).toMatch(/RCT_EXTERN_MODULE\s*\(OpusCopy,/);
    for (const method of Object.keys(native)) {
      expect(kotlin).toMatch(new RegExp(`@ReactMethod\\s+fun ${method}\\(`));
      expect(objc).toMatch(new RegExp(`RCT_EXTERN_METHOD\\(${method}\\s*:`));
    }
    for (const field of Object.keys(copy)) {
      expect(kotlin).toMatch(new RegExp(`put(?:String|Double)\\("${field}"`));
      expect(swift).toContain(`"${field}":`);
    }
  });
});
