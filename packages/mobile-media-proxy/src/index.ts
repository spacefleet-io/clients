// @space/mobile-media-proxy: the native loopback decrypt proxy (Android, Kotlin). It serves the user's encrypted storage
// objects decrypted on 127.0.0.1: HLS sessions for Badger's mpv player (`PlaybackBridge.startProxy`) and plain byte-range
// files stored as 1 MiB SFV1 chunks for Parrot's ExoPlayer (`MediaProxy.registerChunkedFile`, PAR-FMT-01).

export {
  MediaProxy,
  PLAYBACK_DOWNLOAD_EVENT,
  PLAYBACK_OBJECT_FAILED_EVENT,
  PLAYBACK_TRAFFIC_EVENT,
  PlaybackBridge,
  parsePlaybackObjectFailure,
  type PlaybackDownload,
  type PlaybackObjectFailure,
} from "./PlaybackBridge";
export { accountProxyConfig } from "./accountProxy";
export { resolveGatewayCandidates } from "./playbackGateway";
export type {
  ChunkedFile,
  ChunkedFileChunk,
  MediaProxyStartArgs,
  StartProxyArgs,
  StartProxyConfig,
} from "./types";
// OFFL-NET-01: one reachability tracker for both apps (device signal as a hint, a bounded API probe as the truth).
export {
  dumpReach,
  getReach,
  onReachable,
  recheckReach,
  reportRequestFailed,
  reportRequestOk,
  subscribeReach,
  useReach,
  type Reach,
} from "./reachability";
