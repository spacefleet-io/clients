/**
 * PAR-FIELD-02: measures a song's tempo off the window, so a long song never freezes it. The samples come moved, not
 * copied.
 */
import { detectTempo } from "@space/tempo";
import type { TempoReply, TempoRequest } from "./tempo";

self.addEventListener("message", (event: MessageEvent<TempoRequest>) => {
  const { id, samples, sampleRate } = event.data;
  let reply: TempoReply;
  try {
    reply = { id, estimate: detectTempo(samples, sampleRate) };
  } catch (error) {
    reply = { id, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
});
