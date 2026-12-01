/**
 * @test-id FAULT-HANG-UPLOAD-001
 * @level unit
 * @tag @bugfix @regression-proof
 * @why SF_FAULT_HANG_UPLOAD_MS is the test-only fault the desktop e2e suites arm so a job's upload sits still long
 *   enough to observe it (runtime-crash-recovery needs the job listed below 30% before SF_FAULT_PROCESS_EXIT_AFTER_PCT
 *   kills the runtime). ingest-core uploads every piece of a job at once, and the hang used to hold only the first
 *   piece: the others went through at once, the upload passed 30% in about 100 ms and the runtime died before the
 *   renderer's runtimeJobs poll ever listed the job (desktop-e2e CHECKED run 56599, badger-desktop 0.1.93). The hang
 *   must hold every piece of the job until it elapses, then let them all through.
 * @covers apps/runtime/src/modules/badger.ts armUploadFaultForJob / installFaultUploadWrapperIfNeeded
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { armUploadFaultForJob } from "../src/modules/badger";

type UploadFn = (token: string, objectKey: string, payload: unknown, options?: unknown) => Promise<unknown>;

const h = vi.hoisted(() => ({
  wrapper: null as null | ((token: string, objectKey: string, payload: unknown, options?: unknown) => Promise<unknown>),
  passedThrough: [] as string[],
}));

vi.mock("../src/core/content/storageBridge", () => ({
  createRuntimeContentStorageBridge: () => ({}),
  createRuntimeMediaStorageTransport: () => ({
    uploadStorageObject: async (_token: string, objectKey: string) => {
      h.passedThrough.push(objectKey);
      return { key: objectKey };
    },
  }),
}));

vi.mock("@space/ingest-core/mediaProcessor", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  configureMediaIngestRuntime: (next: { uploadStorageObject?: UploadFn }) => {
    if (next.uploadStorageObject) h.wrapper = next.uploadStorageObject;
  },
}));

const HANG_MS = 3_000;
const PIECES = ["init", "chunk-0", "chunk-1", "chunk-2"];

const log = (msg: string) => console.info(`[FAULT-HANG-UPLOAD-001] ${msg}`);

beforeEach(() => {
  vi.useFakeTimers();
  h.passedThrough.length = 0;
  vi.stubEnv("SF_FAULT_HANG_UPLOAD_MS", String(HANG_MS));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const uploadAllAtOnce = () => {
  const wrapper = h.wrapper;
  if (!wrapper) throw new Error("fault upload wrapper was not installed by armUploadFaultForJob");
  // ingest-core's uploadProducedMedia starts every piece of a job together (Promise.all).
  return Promise.all(PIECES.map((key) => wrapper("tok", key, new Uint8Array(1))));
};

describe("SF_FAULT_HANG_UPLOAD_MS holds a job's whole upload", () => {
  it("lets no piece through before the hang elapses, then lets every piece through", async () => {
    armUploadFaultForJob();
    const done = uploadAllAtOnce();

    await vi.advanceTimersByTimeAsync(HANG_MS - 1);
    log(`after ${HANG_MS - 1} ms passedThrough=${JSON.stringify(h.passedThrough)}`);
    expect(h.passedThrough, "no piece may reach the gateway while the hang holds").toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    await done;
    log(`after ${HANG_MS} ms passedThrough=${JSON.stringify(h.passedThrough)}`);
    expect([...h.passedThrough].sort()).toEqual([...PIECES].sort());
  });

  it("holds once per job: pieces sent after the hang elapsed go straight through", async () => {
    armUploadFaultForJob();
    const first = uploadAllAtOnce();
    await vi.advanceTimersByTimeAsync(HANG_MS);
    await first;
    h.passedThrough.length = 0;

    await h.wrapper!("tok", "late-chunk", new Uint8Array(1));
    log(`late piece passedThrough=${JSON.stringify(h.passedThrough)}`);
    expect(h.passedThrough).toEqual(["late-chunk"]);
  });
});
