import type { ProcessControlBackend, ProcessHandle } from "@space/desktop-platform";
import { getDesktopPlatform } from "@space/desktop-platform";
import { getEffectiveCpuCount } from "./hostCpu";

/**
 * What a transcode does while a video plays on this computer (#25, Chris
 * 2026-10-13). One policy for the whole runtime, the SAME lease the upload
 * gate uses (`uploadPlaybackGate`, content-core): the runtime binds the two in
 * `apps/runtime/src/core/encodePlaybackBinding.ts`. This module owns the
 * effect on ffmpeg processes; it never decides anything.
 *
 *   full     nothing changes
 *   throttle every running and newly started transcode ffmpeg is confined to
 *            ONE logical core (all of them share that one core)
 *   pause    every running transcode ffmpeg is FROZEN in place (the process is
 *            suspended, nothing restarts, no work is lost) and no new
 *            transcode starts; everything continues from the same point when
 *            the policy leaves `pause`
 *
 * A host with NO hardware video encoder (INGS-LANE-04, #5775, Chris
 * 2026-12-02) adds limits for SOFTWARE transcodes (CPU video encodes, the AAC
 * audio pass, preview / skip-signature decodes), whatever the policy above:
 *   - one software transcode at a time (`admit` holds the next until the slot
 *     frees);
 *   - frozen while a video plays or the user interacts (`setActivity`), and
 *     no new one starts then; continued once both are idle;
 *   - confined to every core but one (`max(1, effective cores − 1)`).
 * Until `setHostEncoder` says so (unknown host) or on a hardware host, the
 * policy alone applies, exactly as before.
 *
 * Only children registered with `attach` / an admission are touched, and only
 * transcode encodes register (`playbackGated` on the ffmpeg task; probes and
 * ffprobe are short and are not gated).
 *
 * This module owns NO OS code: the effect on a process (freeze, N cores,
 * restore) is `getDesktopPlatform().processes.control`, a
 * `ProcessControlBackend` defined by `@space/desktop-platform-contract` and
 * implemented per OS in `@space/desktop-platform-<os>` (Linux: SIGSTOP/SIGCONT
 * + `taskset`). The
 * backend is resolved on first use; tests pass their own through `backend`.
 *
 * Nothing here can stay stuck: the policy follows the lease (it expires on its
 * own), user activity is a lease as well, `resumeNow` thaws a child before it
 * is killed (a stopped process does not act on SIGTERM), and `shutdown` thaws
 * everything and admits every waiter.
 */

export type EncodePlaybackPolicy = "full" | "throttle" | "pause";

/** Software transcodes that may run at once on a host with no hardware encoder (INGS-LANE-04). */
export const SOFTWARE_ENCODE_SLOTS = 1;

/** What a registered child hands back to its spawner. */
export type ChildGate = {
  /** The child exited (or was never real): forget it. */
  release: () => void;
  /** About to be killed: thaw it so the signal is delivered, and never freeze it again. */
  resumeNow: () => void;
  isSuspended: () => boolean;
  /** Frozen / thawed notifications, for wall-clock timers that must not count frozen time. Returns an unsubscribe. */
  onSuspendedChange: (listener: (suspended: boolean) => void) => () => void;
};

/**
 * Permission to start one transcode. A software admission holds a software
 * slot from the moment it is granted until the child it `attach`es is
 * released, or until `cancel` (the spawn never happened).
 */
export type Admission = {
  /** Register the spawned child (consumes the admission; an undefined pid frees the slot). */
  attach: (pid: number | undefined) => ChildGate;
  /** The transcode will not spawn: give the slot back. Idempotent; a no-op once attached. */
  cancel: () => void;
};

export type ChildKind = { software?: boolean };

export type EncodeActivity = { playbackActive?: boolean; userActive?: boolean };

export type EncodePlaybackGate = {
  getPolicy: () => EncodePlaybackPolicy;
  setPolicy: (policy: EncodePlaybackPolicy, context?: Record<string, unknown>) => void;
  /** Whether this host has a working hardware video encoder (INGS-LANE-04 applies when it has none). */
  setHostEncoder: (host: { hardware: boolean }, context?: Record<string, unknown>) => void;
  /** Playback / user interaction on this computer (omitted fields keep their value). */
  setActivity: (activity: EncodeActivity, context?: Record<string, unknown>) => void;
  /** Register a running child directly (no admission, no slot wait). */
  attach: (pid: number | undefined, kind?: ChildKind) => ChildGate;
  /**
   * Resolves an admission once a new transcode may start: immediately unless
   * the policy is `pause`, or (software, software-only host) the user is busy
   * or the software slot is taken. `null` when `signal` aborted first.
   */
  admit: (signal?: AbortSignal, kind?: ChildKind) => Promise<Admission | null>;
  /** Whether `admit` with this kind would resolve without waiting right now. */
  canStartNow: (kind?: ChildKind) => boolean;
  snapshot: () => {
    policy: EncodePlaybackPolicy;
    hostSoftwareOnly: boolean | null;
    playbackActive: boolean;
    userActive: boolean;
    children: number;
    suspended: number;
    throttled: number;
    softwareSlots: number;
    waiting: number;
    backend: string;
  };
  /** Runtime is going down: thaw and restore everything, release waiters, ignore further changes. Permanent. */
  shutdown: () => void;
};

export type EncodePlaybackGateDeps = {
  /** Default: the host platform's `processes.control`, resolved on first use. */
  backend?: ProcessControlBackend;
  /** Effective logical cores of this host (the software cap leaves one free). */
  cpuCount: () => number;
  info: (message: string, data: Record<string, unknown>) => void;
  warn: (message: string, data: Record<string, unknown>) => void;
};

/** Gate handle of a child that is not (or could not be) controlled. */
export const NOT_GATED_CHILD: ChildGate = {
  release: () => {},
  resumeNow: () => {},
  isSuspended: () => false,
  onSuspendedChange: () => () => {},
};

type Child = {
  pid: number;
  handle: ProcessHandle;
  software: boolean;
  suspended: boolean;
  /** Cores the child is confined to, null while not throttled. */
  throttledCores: number | null;
  /** About to be killed: left alone from now on. */
  doomed: boolean;
  listeners: Set<(suspended: boolean) => void>;
};

type Waiter = { software: boolean; since: number; resolve: (admission: Admission | null) => void; cleanup: () => void };

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export const createEncodePlaybackGate = (overrides: Partial<EncodePlaybackGateDeps> = {}): EncodePlaybackGate => {
  const deps = {
    cpuCount: () => getEffectiveCpuCount().count,
    // One line of JSON per record: the ultimate harness follows the gate from runtime.log (e2e-ultimate/lib/encodeGate.ts).
    info: (message: string, data: Record<string, unknown>) => console.info(`${message} ${JSON.stringify(data)}`),
    warn: (message: string, data: Record<string, unknown>) => console.warn(`${message} ${JSON.stringify(data)}`),
    ...overrides,
  };
  let backend: ProcessControlBackend | null = overrides.backend ?? null;
  // Resolved on first use, not at import: a host OS without a platform package
  // must not break importing this module (the singleton below is built at import).
  const backendOf = (): ProcessControlBackend => (backend ??= getDesktopPlatform().processes.control);
  let policy: EncodePlaybackPolicy = "full";
  let hostSoftwareOnly: boolean | null = null;
  let playbackActive = false;
  let userActive = false;
  let closed = false;
  let failureLogged = false;
  let reconcileTimer: ReturnType<typeof setInterval> | null = null;
  /** Software admissions granted but not attached yet. */
  let reservedSoftware = 0;
  const children = new Set<Child>();
  const waiters: Waiter[] = [];

  const limitsActive = () => !closed && hostSoftwareOnly === true;
  const busy = () => playbackActive || userActive;
  const softwareSlots = () => reservedSoftware + [...children].filter((child) => child.software).length;
  const softwareCap = () => Math.max(1, deps.cpuCount() - 1);

  /** Runs one OS call; a failure is logged once per process and never reaches the encode. */
  const attempt = (action: string, pid: number, fn: () => void): boolean => {
    try {
      fn();
      return true;
    } catch (err) {
      if (!failureLogged) {
        failureLogged = true;
        deps.warn("[ffmpeg] playback gate could not control an encoder process (logged once)", {
          action,
          pid,
          backend: backend?.name ?? "unresolved",
          policy,
          error: errorMessage(err),
        });
      }
      return false;
    }
  };

  const setSuspended = (child: Child, suspended: boolean) => {
    child.suspended = suspended;
    for (const listener of [...child.listeners]) listener(suspended);
  };

  /** What `child` should be now: its core count (null = unthrottled) and whether it is frozen. */
  const wanted = (child: Child): { cores: number | null; suspend: boolean } => {
    if (closed) return { cores: null, suspend: false };
    if (child.software && limitsActive()) {
      // INGS-LANE-02's one-core throttle is narrower than the cap: keep it while it is asked for.
      return { cores: policy === "throttle" ? 1 : softwareCap(), suspend: busy() || policy === "pause" };
    }
    // A frozen child's cores do not matter: pause leaves them as they are.
    return { cores: policy === "throttle" ? 1 : policy === "pause" ? child.throttledCores : null, suspend: policy === "pause" };
  };

  const apply = (child: Child) => {
    if (child.doomed) return;
    const want = wanted(child);
    // Cores first, then freeze/thaw: a thawing child must already be pinned,
    // or it would run full width for an instant.
    if (want.cores !== null && child.throttledCores !== want.cores) {
      const cores = want.cores;
      if (attempt("throttle", child.pid, () => child.handle.throttle(cores))) child.throttledCores = cores;
    } else if (want.cores === null && child.throttledCores !== null) {
      if (attempt("unthrottle", child.pid, () => child.handle.unthrottle())) child.throttledCores = null;
    }
    if (want.suspend && !child.suspended) {
      if (attempt("suspend", child.pid, () => child.handle.suspend())) setSuspended(child, true);
    } else if (!want.suspend && child.suspended) {
      if (attempt("resume", child.pid, () => child.handle.resume())) setSuspended(child, false);
    }
  };

  const syncReconcileTimer = () => {
    const reconcileMs = backend?.reconcileMs ?? 0;
    const needed = reconcileMs > 0 && !closed && [...children].some((child) => child.throttledCores !== null && !child.doomed);
    if (needed && reconcileTimer === null) {
      reconcileTimer = setInterval(() => {
        for (const child of children) {
          if (child.throttledCores !== null && !child.doomed) attempt("refresh", child.pid, () => child.handle.refresh?.());
        }
      }, reconcileMs);
      reconcileTimer.unref?.();
    } else if (!needed && reconcileTimer !== null) {
      clearInterval(reconcileTimer);
      reconcileTimer = null;
    }
  };

  const snapshot = () => ({
    policy,
    hostSoftwareOnly,
    playbackActive,
    userActive,
    children: children.size,
    suspended: [...children].filter((child) => child.suspended).length,
    throttled: [...children].filter((child) => child.throttledCores !== null).length,
    softwareSlots: softwareSlots(),
    waiting: waiters.length,
    backend: backend?.name ?? "unresolved",
  });

  const register = (pid: number | undefined, software: boolean): ChildGate => {
    if (closed || typeof pid !== "number") return NOT_GATED_CHILD;
    let handle: ProcessHandle | null = null;
    attempt("open", pid, () => {
      handle = backendOf().open(pid);
    });
    if (!handle) return NOT_GATED_CHILD;
    const child: Child = { pid, handle, software, suspended: false, throttledCores: null, doomed: false, listeners: new Set() };
    children.add(child);
    apply(child);
    syncReconcileTimer();
    if (software && limitsActive()) {
      deps.info("[ffmpeg] playback gate software encode started", { pid, cores: child.throttledCores, frozen: child.suspended, ...snapshot() });
    }
    return {
      release: () => {
        if (!children.delete(child)) return;
        attempt("close", pid, () => child.handle.close());
        child.listeners.clear();
        syncReconcileTimer();
        if (software) pump();
      },
      resumeNow: () => {
        child.doomed = true;
        if (child.suspended && attempt("resume", pid, () => child.handle.resume())) setSuspended(child, false);
      },
      isSuspended: () => child.suspended,
      onSuspendedChange: (listener) => {
        child.listeners.add(listener);
        return () => {
          child.listeners.delete(listener);
        };
      },
    };
  };

  const mayStart = (software: boolean): boolean => {
    if (closed) return true;
    if (policy === "pause") return false;
    if (!software || !limitsActive()) return true;
    return !busy() && softwareSlots() < SOFTWARE_ENCODE_SLOTS;
  };

  const grant = (software: boolean): Admission => {
    // Counted whatever the host: a host found software-only later sees the slot taken.
    let state: "reserved" | "done" = "reserved";
    if (software) reservedSoftware += 1;
    const settle = () => {
      if (state === "done") return false;
      state = "done";
      if (software) reservedSoftware -= 1;
      return true;
    };
    return {
      attach: (pid) => {
        if (!settle()) return NOT_GATED_CHILD;
        const gate = register(pid, software);
        if (gate === NOT_GATED_CHILD && software) pump();
        return gate;
      },
      cancel: () => {
        if (settle() && software) pump();
      },
    };
  };

  /** Admits waiters in arrival order while they may start (each software grant takes the slot). */
  function pump() {
    while (waiters.length > 0 && mayStart(waiters[0]!.software)) {
      const waiter = waiters[0]!;
      waiter.cleanup();
      const admission = grant(waiter.software);
      if (waiter.software && limitsActive()) {
        deps.info("[ffmpeg] playback gate software encode admitted", { waitedMs: Date.now() - waiter.since, ...snapshot() });
      }
      waiter.resolve(admission);
    }
  }

  const reapply = () => {
    for (const child of [...children]) apply(child);
    syncReconcileTimer();
    pump();
  };

  return {
    getPolicy: () => policy,
    setPolicy: (next, context = {}) => {
      if (closed || next === policy) return;
      const from = policy;
      policy = next;
      reapply();
      deps.info("[ffmpeg] playback gate policy changed", { from, to: next, ...snapshot(), ...context });
    },
    setHostEncoder: ({ hardware }, context = {}) => {
      if (closed || hostSoftwareOnly === !hardware) return;
      hostSoftwareOnly = !hardware;
      reapply();
      deps.info("[ffmpeg] playback gate host encoder", {
        hardware,
        softwareLimits: hostSoftwareOnly,
        softwareCores: hostSoftwareOnly ? softwareCap() : null,
        ...snapshot(),
        ...context,
      });
    },
    setActivity: (activity, context = {}) => {
      if (closed) return;
      const nextPlayback = activity.playbackActive ?? playbackActive;
      const nextUser = activity.userActive ?? userActive;
      if (nextPlayback === playbackActive && nextUser === userActive) return;
      const from = { playbackActive, userActive };
      playbackActive = nextPlayback;
      userActive = nextUser;
      reapply();
      deps.info("[ffmpeg] playback gate activity changed", { from, ...snapshot(), ...context });
    },
    attach: (pid, kind = {}) => register(pid, kind.software === true),
    canStartNow: (kind = {}) => waiters.length === 0 && mayStart(kind.software === true),
    admit: (signal, kind = {}) => {
      const software = kind.software === true;
      if (signal?.aborted) return Promise.resolve(null);
      if (waiters.length === 0 && mayStart(software)) return Promise.resolve(grant(software));
      // Not Promise.withResolvers: the desktop typecheck compiles this file
      // against a pre-ES2024 lib.
      return new Promise<Admission | null>((resolve) => {
        const onAbort = () => {
          waiter.cleanup();
          resolve(null);
        };
        const waiter: Waiter = {
          software,
          since: Date.now(),
          resolve,
          cleanup: () => {
            const index = waiters.indexOf(waiter);
            if (index >= 0) waiters.splice(index, 1);
            signal?.removeEventListener("abort", onAbort);
          },
        };
        waiters.push(waiter);
        signal?.addEventListener("abort", onAbort, { once: true });
        if (software && limitsActive()) {
          deps.info("[ffmpeg] playback gate software encode waiting", { busy: busy(), ...snapshot() });
        }
      });
    },
    snapshot,
    shutdown: () => {
      if (closed) return;
      const before = snapshot();
      closed = true;
      reapply();
      deps.info("[ffmpeg] playback gate shut down: encoders thawed", before);
    },
  };
};

/** The runtime-wide gate every gated `@space/ffmpeg` spawn registers with. */
export const encodePlaybackGate: EncodePlaybackGate = createEncodePlaybackGate();
