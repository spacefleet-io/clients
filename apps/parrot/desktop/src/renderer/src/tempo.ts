/**
 * PAR-FIELD-02: a song's tempo from its decoded audio, with Parrot's own detector (`@space/tempo`, 10–400 BPM), in a
 * worker of its own. Where no worker exists (the tests), it runs here.
 */
import { detectTempo, downmix, type TempoEstimate } from "@space/tempo";

export type TempoRequest = { id: number; samples: Float32Array; sampleRate: number };
export type TempoReply = { id: number; estimate: TempoEstimate | null } | { id: number; error: string };

type Decoded = { numberOfChannels: number; sampleRate: number; getChannelData: (channel: number) => Float32Array };

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, { resolve: (estimate: TempoEstimate | null) => void; reject: (error: Error) => void }>();

const tempoWorker = (): Worker => {
  if (worker) return worker;
  const started = new Worker(new URL("./tempo.worker.ts", import.meta.url), { type: "module", name: "parrot-tempo" });
  started.addEventListener("message", (event: MessageEvent<TempoReply>) => {
    const reply = event.data;
    const asked = waiting.get(reply.id);
    waiting.delete(reply.id);
    if ("error" in reply) asked?.reject(new Error(reply.error));
    else asked?.resolve(reply.estimate);
  });
  started.addEventListener("error", (event) => {
    // A worker that failed to load answers nothing: every waiting song fails, and the next one starts a new worker.
    const error = new Error(`the tempo worker failed: ${event.message}`);
    for (const asked of waiting.values()) asked.reject(error);
    waiting.clear();
    worker = null;
  });
  worker = started;
  return started;
};

/** The tempo of decoded audio, null when it has no beat. The decoded audio is left as it is. */
export const measureTempo = (decoded: Decoded): Promise<TempoEstimate | null> => {
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, channel) => decoded.getChannelData(channel));
  if (typeof Worker === "undefined") return Promise.resolve(detectTempo(downmix(channels), decoded.sampleRate));
  // The worker gets a mono copy of its own: a single channel is copied, several are mixed into a new array.
  const samples = channels.length === 1 ? channels[0]!.slice() : downmix(channels);
  const id = nextId++;
  const { promise, resolve, reject } = Promise.withResolvers<TempoEstimate | null>();
  waiting.set(id, { resolve, reject });
  tempoWorker().postMessage({ id, samples, sampleRate: decoded.sampleRate } satisfies TempoRequest, [samples.buffer]);
  return promise;
};
