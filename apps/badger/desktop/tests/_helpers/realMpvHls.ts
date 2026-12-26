// Real mpv against an HLS title: ingest-core-style DASH packaging, mpv's JSON IPC, and the bundled player's environment.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import type { ResolvedExternalMpvTarget } from "@space/mpv";
import { timelineDurations } from "./dashTimeline";

// Real-clock waits are deliberate: callers poll a separate mpv process (demuxer, decoder, IPC) whose clock fake
// timers cannot control. Every wait is a bounded poll on an observable condition.
export const sleep = (ms: number): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
};

/** Run one command on mpv's JSON IPC socket and return its reply. */
export const mpvIpc = (sock: string, command: unknown[]): Promise<{ data?: unknown; error?: string }> => {
  const { promise, resolve, reject } = Promise.withResolvers<{ data?: unknown; error?: string }>();
  const client = createConnection(sock);
  let buf = "";
  const timer = setTimeout(() => {
    client.destroy();
    reject(new Error(`mpv ipc timeout ${JSON.stringify(command)}`));
  }, 5_000);
  client.on("connect", () => client.write(`${JSON.stringify({ command, request_id: 7 })}\n`));
  client.on("data", (chunk) => {
    buf += chunk.toString();
    const lines = buf.split("\n");
    buf = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { request_id?: number; data?: unknown; error?: string };
      if (msg.request_id === 7) {
        clearTimeout(timer);
        client.end();
        resolve(msg);
        return;
      }
    }
  });
  client.on("error", (err) => {
    clearTimeout(timer);
    reject(err);
  });
  return promise;
};

/** Package `args` (ffmpeg input + mapping) as one DASH representation in `<objects>/<kind>`, as a playback server track. */
export const packageDashTrack = (args: string[], objects: string, kind: string, segmentSeconds: number) => {
  const outDir = join(objects, kind);
  mkdirSync(outDir, { recursive: true });
  const res = spawnSync("ffmpeg", [
    "-v", "error", "-y", ...args,
    "-f", "dash", "-seg_duration", String(segmentSeconds), "-use_timeline", "1", "-use_template", "1",
    "-init_seg_name", "init-$RepresentationID$.mp4", "-media_seg_name", "seg-$Number%05d$.m4s",
    join(outDir, "manifest.mpd"),
  ]);
  if (res.status !== 0) throw new Error(`ffmpeg dash failed: ${res.stderr?.toString()}`);
  const durations = timelineDurations(readFileSync(join(outDir, "manifest.mpd"), "utf8"));
  const files = readdirSync(outDir).filter((f) => f.startsWith("seg-")).sort();
  if (files.length !== durations.length) {
    throw new Error(`dash output in ${outDir}: ${files.length} segment files for ${durations.length} timeline entries`);
  }
  return {
    initKey: `${kind}/init-0.mp4`,
    codecString: null,
    segments: files.map((f, i) => ({ key: `${kind}/${f}`, durationSeconds: durations[i]! })),
  };
};

/** The environment `target` needs to find its bundled libraries. */
export const mpvEnv = (target: ResolvedExternalMpvTarget): NodeJS.ProcessEnv => ({
  ...process.env,
  ...(target.kind === "bundle" && target.libDirs.length > 0
    ? { LD_LIBRARY_PATH: [target.libDirs.join(":"), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }
    : {}),
});
