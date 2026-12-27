/**
 * PAR-FIELD-02: a song longer than the decoder takes whole (GAPLESS_MAX_DECODED_MS) has its tempo measured from
 * TEMPO_SECTION_MS of its middle. Its frames are read a few MiB at a time with byte ranges of its address
 * (`openParrotAudioStream`, as the light copy streams a long song, PAR-FMT-02); only the packets from just before the
 * section to its end are decoded (WebCodecs' AudioDecoder, or WAV's plain samples), and the section is kept as one
 * mono channel, so memory stays bounded however long the song is.
 */
import { openParrotAudioStream, pcmToPlanar } from "@space/parrot-core";

/** Length of the middle section a long song's tempo is measured from. */
export const TEMPO_SECTION_MS = 10 * 60_000;
/** Decoded before the section and dropped, so the decoder (MP3's bit reservoir, overlapping frames) has settled. */
const PREROLL_SECONDS = 2;
/** Decoder requests queued before reading waits (backpressure). */
const MAX_QUEUE = 8;

/** The containers the song's address serves (Apple Lossless is served as WAV), by its Content-Type. */
const CONTAINER_OF: Readonly<Record<string, string>> = {
  "audio/mpeg": "mp3",
  "audio/aac": "adts",
  "audio/flac": "flac",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mp4": "mp4",
};

export type TempoSection = { numberOfChannels: 1; sampleRate: number; getChannelData: (channel: number) => Float32Array; fromMs: number };

const fetchRange = async (url: string, start: number, end: number, signal: AbortSignal): Promise<Response> => {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal });
  if (response.status !== 206) throw new Error(`HTTP ${response.status} for bytes ${start}-${end}`);
  return response;
};

/** The middle TEMPO_SECTION_MS of the song at `url` (a song of `durationMs` by the library), decoded to mono; `signal` stops its reads. */
export const readTempoSection = async (url: string, durationMs: number, signal: AbortSignal): Promise<TempoSection> => {
  const first = await fetchRange(url, 0, 0, signal);
  await first.arrayBuffer();
  const size = Number(first.headers.get("Content-Range")?.split("/")[1]);
  const mime = (first.headers.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
  const container = CONTAINER_OF[mime];
  if (!container) throw new Error(`no frame reader for ${mime || "a file of no type"}`);
  if (!(size > 0)) throw new Error("the file's size is unknown");
  const { track, packets } = await openParrotAudioStream({
    read: async (start, end) => new Uint8Array(await (await fetchRange(url, start, end, signal)).arrayBuffer()),
    size,
    container,
    codec: container === "mp4" ? "aac" : "",
  });
  if (track.kind === "alac") throw new Error("Apple Lossless is read as WAV");

  const seconds = track.totalFrames === null ? durationMs / 1000 : track.totalFrames / track.sampleRate;
  const from = Math.max(0, seconds / 2 - TEMPO_SECTION_MS / 2000);
  const to = from + TEMPO_SECTION_MS / 1000;

  // The decoded sound, in order: `at` is the song time its next sample is at; samples from `from` to `to` are kept.
  let section: Float32Array | null = null;
  let rate = 0;
  let kept = 0;
  let at = 0;
  const take = (channels: Float32Array[], sampleRate: number) => {
    const frames = channels[0]?.length ?? 0;
    const start = at;
    at += frames / sampleRate;
    if (at <= from || start >= to || channels.length === 0) return;
    section ??= new Float32Array(Math.ceil((to - from) * sampleRate));
    rate ||= sampleRate;
    const first = Math.max(0, Math.round((from - start) * sampleRate));
    const last = Math.min(frames, first + section.length - kept);
    for (let frame = first; frame < last; frame += 1) {
      let sum = 0;
      for (const channel of channels) sum += channel[frame]!;
      section[kept++] = sum / channels.length;
    }
  };

  let failure: unknown = null;
  let wake = () => {};
  const decoder =
    track.kind === "webcodecs"
      ? new AudioDecoder({
          output: (data) => {
            const channels = Array.from({ length: data.numberOfChannels }, (_, plane) => {
              const out = new Float32Array(data.numberOfFrames);
              data.copyTo(out, { planeIndex: plane, format: "f32-planar" });
              return out;
            });
            const sampleRate = data.sampleRate;
            data.close();
            take(channels, sampleRate);
          },
          error: (error) => {
            failure ??= error;
            wake();
          },
        })
      : null;
  if (decoder && track.kind === "webcodecs") {
    const config: AudioDecoderConfig = {
      codec: track.codec,
      sampleRate: track.sampleRate,
      numberOfChannels: track.channels,
      ...(track.description ? { description: track.description } : {}),
    };
    if (!(await AudioDecoder.isConfigSupported(config)).supported) throw new Error(`no decoder for ${track.codec}`);
    decoder.configure(config);
  }
  const assertGoing = () => {
    if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
  };

  try {
    // Where the packets are in the song, from their own frame counts (Vorbis gives none: it is decoded from the start).
    let position = 0;
    let decoding = false;
    for await (const packet of packets) {
      assertGoing();
      const length = packet.frames / track.sampleRate;
      if (!decoding && packet.frames > 0 && position + length < from - PREROLL_SECONDS) {
        position += length;
        continue;
      }
      if (!decoding) {
        decoding = true;
        at = position;
      }
      if (decoder) {
        decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(position * 1_000_000), data: packet.bytes }));
        while (!failure && decoder.decodeQueueSize > MAX_QUEUE) {
          const { promise, resolve } = Promise.withResolvers<void>();
          wake = resolve;
          decoder.addEventListener("dequeue", () => resolve(), { once: true });
          await promise;
        }
      } else if (track.kind === "pcm") take(pcmToPlanar(packet.bytes, packet.frames, track.channels, track.bits, track.float), track.sampleRate);
      position += length;
      if (at >= to || (packet.frames > 0 && position >= to)) break;
    }
    if (decoder) await decoder.flush();
    assertGoing();
  } finally {
    if (decoder && decoder.state !== "closed") decoder.close();
  }
  const decoded = section as Float32Array | null;
  if (!decoded || kept === 0) throw new Error("nothing decoded in the middle of the song");
  const samples = decoded.subarray(0, kept);
  return { numberOfChannels: 1, sampleRate: rate, getChannelData: () => samples, fromMs: Math.round(from * 1000) };
};
