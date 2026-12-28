import {
  badgerPlaybackPrepareStream,
  badgerPlaybackReleaseStream,
  badgerPlaybackGetSignedUrlMetrics,
  badgerPlaybackResetSignedUrlMetrics,
  badgerPlaybackRecordSignedUrlRequest,
  badgerPlaybackSetUploadPolicy,
  badgerPreviewsGetStatus,
  badgerPreviewsGetCatchUp,
  badgerPreviewsRetryCatchUp,
  badgerPreviewsSetCatchUpVideo,
  type BadgerPreviewsCatchUp,
} from "@space/runtime-contracts";
import { createRuntimeSession, type RuntimeSessionHandle } from "@space/runtime-client/session";
import { createRuntimeCommandClient } from "@space/runtime-client/command";
import type { UploadActivity } from "../shared/uploadPlaybackDefault";
import { runtimeOwnerSecretProvider } from "./runtimeOwnerSecret";

type RuntimeFetch = typeof fetch;

type RuntimeLogger = {
  info: (payload: Record<string, unknown>, message?: string) => void;
  warn: (payload: Record<string, unknown>, message?: string) => void;
};

const DEFAULT_RUNTIME_BASE_URL = "http://127.0.0.1:3020";

// Every runtime record command costs a publish, a ring persist and a WS fan-out
// (#25), so object fetches during playback are coalesced into one command.
const SIGNED_URL_FLUSH_INTERVAL_MS = 2_000;

const normalizeBaseUrl = (value: string) => value.trim().replace(/\/+$/, "");

export class PlaybackRuntimeBridge {
  private session: RuntimeSessionHandle | null = null;
  private client: ReturnType<typeof createRuntimeCommandClient> | null = null;
  private readonly runtimeBaseUrl: string;
  private readonly fetchImpl: RuntimeFetch;
  private pendingSignedUrlRequests = 0;
  private signedUrlFlushTimer: NodeJS.Timeout | null = null;
  private signedUrlFlushChain: Promise<void> = Promise.resolve();

  constructor(
    fetchImpl: RuntimeFetch = fetch,
    runtimeBaseUrl: string = normalizeBaseUrl(
      String(process.env.SF_RUNTIME_BASE_URL ?? DEFAULT_RUNTIME_BASE_URL)
    ),
    private readonly logger: RuntimeLogger | null = null,
    /** False while the guardian is starting or restarting the runtime, or has given up on it. */
    private readonly isRuntimeUp: () => boolean = () => true
  ) {
    this.fetchImpl = fetchImpl;
    this.runtimeBaseUrl = normalizeBaseUrl(runtimeBaseUrl);
  }

  /** Null while no command can land: signed out, or the runtime is not up (every caller treats both as "not reachable"). */
  private get reachableClient() {
    return this.isRuntimeUp() ? this.client : null;
  }

  /**
   * A command cut off by a runtime restart is an echo of a fault the guardian already reports, so it logs at info: a
   * warning would open a second Bugsink issue for it (REL-LOG-06, BADGER-DESKTOP-51).
   */
  private logFailure(payload: Record<string, unknown>, message: string) {
    if (this.isRuntimeUp()) this.logger?.warn(payload, message);
    else this.logger?.info(payload, message);
  }

  setBackendToken(token: string | null) {
    const normalized = typeof token === "string" && token.trim().length > 0 ? token.trim() : null;
    if (!normalized) {
      // Captures the current client, so requests recorded before sign-out still reach the runtime.
      void this.flushSignedUrlRequests();
      this.session = null;
      this.client = null;
      return;
    }
    if (this.session) {
      this.session.setBackendToken(normalized);
    } else {
      this.session = createRuntimeSession({
        runtimeBaseUrl: this.runtimeBaseUrl,
        backendToken: normalized,
        apps: ["badger"],
        ownerSecret: runtimeOwnerSecretProvider,
        fetchImpl: this.fetchImpl,
      });
      this.client = createRuntimeCommandClient({
        session: this.session,
        runtimeBaseUrl: this.runtimeBaseUrl,
        fetchImpl: this.fetchImpl,
        requestIdPrefix: "desktop-badger",
      });
    }
  }

  async prepareSession(payload: Record<string, unknown>) {
    const client = this.reachableClient;
    if (!client) return null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the IPC payload is untyped here; the runtime command validates it
      const result = await client.sendCommand(badgerPlaybackPrepareStream, payload as any);
      const sessionId =
        typeof result?.sessionId === "string" && result.sessionId.trim().length > 0
          ? result.sessionId.trim()
          : null;
      if (!sessionId) return null;
      return { sessionId };
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_playback_prepare_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime playback prepare mirror failed"
      );
      return null;
    }
  }

  async mirrorPrepare(payload: Record<string, unknown>) {
    await this.prepareSession(payload);
  }

  async mirrorRelease(payload: Record<string, unknown>) {
    const client = this.reachableClient;
    if (!client) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the IPC payload is untyped here; the runtime command validates it
      await client.sendCommand(badgerPlaybackReleaseStream, payload as any);
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_playback_release_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime playback release mirror failed"
      );
    }
  }

  /**
   * #25 "uploads while a video plays": hands the runtime the user's mode and a
   * playback lease, plus the user-active lease (#5775). Returns false (never
   * throws) when the runtime is not reachable yet, so the caller retries on its
   * next heartbeat.
   */
  /** What uploads were doing at the last policy message, renewed every few seconds while a video starts or plays (PLAY-LAG-01). */
  private uploadActivity: UploadActivity | null = null;

  getUploadActivity(): UploadActivity | null {
    return this.uploadActivity;
  }

  async sendUploadPolicy(payload: {
    mode: "full" | "throttle" | "pause";
    playbackActive: boolean;
    userActive: boolean;
    leaseMs: number;
  }) {
    const client = this.reachableClient;
    if (!client) return false;
    try {
      const { mode, uploadsInFlight } = await client.sendCommand(badgerPlaybackSetUploadPolicy, payload);
      this.uploadActivity = { mode, uploadsInFlight };
      return true;
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_upload_policy_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime upload policy send failed"
      );
      return false;
    }
  }

  /**
   * MPV-PREV-06: whether the runtime's preview catch-up still means to make this source format's seek-bar previews.
   * Null (never throws) when the runtime is not reachable; the player then shows the "being prepared" hint.
   */
  async getPreviewStatus(formatId: string) {
    const client = this.reachableClient;
    if (!client) return null;
    try {
      const { state, failures, maxAttempts } = await client.sendCommand(badgerPreviewsGetStatus, { formatId });
      return { state, failures, maxAttempts };
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_preview_status_failed",
          formatId,
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime preview status failed"
      );
      return null;
    }
  }

  /**
   * MPV-PREV-07: the skip-detection catch-up as the Jobs tab shows it ("Skip detection: N of M videos").
   * Null (never throws) when the runtime is not reachable; the Jobs tab then hides the card.
   */
  async getCatchUpStatus(): Promise<BadgerPreviewsCatchUp | null> {
    const client = this.reachableClient;
    if (!client) return null;
    try {
      return await client.sendCommand(badgerPreviewsGetCatchUp, {});
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_catch_up_status_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime catch-up status failed"
      );
      return null;
    }
  }

  /** MPV-PREV-07: a skip job's Cancel (`cancel`) or Remove from history (`dismiss`). False when the runtime did not take it. */
  async setCatchUpVideo(formatId: string, action: "cancel" | "dismiss"): Promise<boolean> {
    const client = this.reachableClient;
    if (!client) return false;
    try {
      const result = await client.sendCommand(badgerPreviewsSetCatchUpVideo, { formatId, action });
      return result.ok;
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_catch_up_set_video_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime catch-up set video failed"
      );
      return false;
    }
  }

  /** MPV-PREV-07 "Try again": one video (`formatId`) or all of them. False when the runtime did not take it. */
  async retryCatchUp(formatId: string | null): Promise<boolean> {
    const client = this.reachableClient;
    if (!client) return false;
    try {
      await client.sendCommand(badgerPreviewsRetryCatchUp, formatId ? { formatId } : {});
      return true;
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_catch_up_retry_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime catch-up retry failed"
      );
      return false;
    }
  }

  async getSignedUrlMetrics() {
    const client = this.reachableClient;
    if (!client) return null;
    await this.flushSignedUrlRequests();
    try {
      const result = await client.sendCommand(badgerPlaybackGetSignedUrlMetrics, {});
      return {
        resetAt:
          typeof result?.resetAt === "string" && result.resetAt.trim().length > 0
            ? result.resetAt
            : new Date().toISOString(),
        requests: typeof result?.requests === "number" && Number.isFinite(result.requests) ? result.requests : 0,
      };
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_playback_metrics_get_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime playback metrics get failed"
      );
      return null;
    }
  }

  async resetSignedUrlMetrics() {
    const client = this.reachableClient;
    if (!client) return null;
    await this.flushSignedUrlRequests();
    try {
      const result = await client.sendCommand(badgerPlaybackResetSignedUrlMetrics, {});
      return {
        resetAt:
          typeof result?.resetAt === "string" && result.resetAt.trim().length > 0
            ? result.resetAt
            : new Date().toISOString(),
        requests: typeof result?.requests === "number" && Number.isFinite(result.requests) ? result.requests : 0,
      };
    } catch (error) {
      this.logFailure(
        {
          event: "runtime_badger_playback_metrics_reset_failed",
          message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
        },
        "runtime playback metrics reset failed"
      );
      return null;
    }
  }

  recordSignedUrlRequest(increment = 1) {
    if (!this.client) return;
    this.pendingSignedUrlRequests += increment;
    if (this.signedUrlFlushTimer) return;
    this.signedUrlFlushTimer = setTimeout(() => {
      this.signedUrlFlushTimer = null;
      void this.flushSignedUrlRequests();
    }, SIGNED_URL_FLUSH_INTERVAL_MS);
    this.signedUrlFlushTimer.unref();
  }

  /**
   * Sends the coalesced signed-url request count in one runtime command and
   * resolves once every earlier flush has landed, so stats readers (and quit)
   * observe each recorded request.
   */
  flushSignedUrlRequests(): Promise<void> {
    this.clearSignedUrlFlushTimer();
    const increment = this.pendingSignedUrlRequests;
    this.pendingSignedUrlRequests = 0;
    const client = this.reachableClient;
    if (increment > 0 && client) {
      this.signedUrlFlushChain = this.signedUrlFlushChain.then(async () => {
        try {
          await client.sendCommand(badgerPlaybackRecordSignedUrlRequest, { increment });
        } catch (error) {
          this.logFailure(
            {
              event: "runtime_badger_playback_metrics_record_failed",
              increment,
              message: error instanceof Error ? error.message : String(error ?? "unknown_error"),
            },
            "runtime playback metrics record failed"
          );
        }
      });
    }
    return this.signedUrlFlushChain;
  }

  private clearSignedUrlFlushTimer() {
    if (!this.signedUrlFlushTimer) return;
    clearTimeout(this.signedUrlFlushTimer);
    this.signedUrlFlushTimer = null;
  }
}
