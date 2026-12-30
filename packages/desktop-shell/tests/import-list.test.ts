/**
 * @test-id DESKTOP-SHELL-IMPORT-LIST-001
 * @level integration (the real list of imports with its real file; the window, the picker and the scan are fakes)
 * @covers packages/desktop-shell/src/import-jobs/main.ts
 * @why UX-JOBS-01, UX-JOBS-03, UX-ADD-01: main's list is what the Jobs panel shows in every desktop app: each account
 *   sees its own imports, one cut short says so after a restart, sources wait behind a running import, and "Import
 *   again" never throws a running import away.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImportList, type ImportListOptions } from "../src/import-jobs/main";
import { IDLE_IMPORT_STATUS, IMPORT_INTERRUPTED, type ImportJob, type ImportStatus } from "../src/import-jobs/types";

type BookJob = ImportJob & { rows?: string[] };

let dir: string;
let user: string;
let closing: boolean;
let scans: string[][];
let sent: BookJob[][];
let ends: unknown[];
let picked: string | null;

const file = () => join(dir, "import-jobs.json");
const list = (options: Partial<ImportListOptions<BookJob>> = {}) =>
  createImportList<BookJob>({
    file: file(),
    userId: () => user,
    closing: () => closing,
    scan: (sources) => void scans.push(sources),
    sendStatus: () => undefined,
    sendJobs: (jobs) => void sent.push(jobs),
    pickFolder: async () => picked,
    jobEnded: (end) => void ends.push(end),
    transientFields: ["rows"],
    log: () => undefined,
    fail: (line) => {
      throw new Error(line);
    },
    ...options,
  });
const at = (patch: Partial<ImportStatus>): ImportStatus => ({ ...IDLE_IMPORT_STATUS, ...patch });
const settled = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "import-list-"));
  user = "u1";
  closing = false;
  scans = [];
  sent = [];
  ends = [];
  picked = null;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the sources that wait behind an import", () => {
  // @req UX-ADD-01[parrot]
  it("start once it ends, and never when the app is closing", async () => {
    const imports = list();
    expect(imports.ask(["/a"])).toEqual({ start: ["/a"], waiting: 0 });
    imports.start(["/a"]);
    imports.set(at({ running: true, phase: "uploading" }));
    expect(imports.ask(["/b"])).toEqual({ start: null, waiting: 1 });
    imports.set(at({ phase: "done", imported: 1 }));
    expect(scans).toEqual([]);
    await settled();
    expect(scans).toEqual([[]]);
    expect(imports.ask([])).toEqual({ start: ["/b"], waiting: 0 });

    imports.start(["/b"]);
    imports.set(at({ running: true, phase: "uploading" }));
    imports.ask(["/c"]);
    closing = true;
    imports.set(at({ phase: "failed", error: IMPORT_INTERRUPTED }));
    await settled();
    expect(scans).toEqual([[]]);
  });
});

describe("the list of imports", () => {
  // @req UX-JOBS-01[parrot]
  it("comes back after a restart, one still running as interrupted, without what only lives while it runs", () => {
    const first = list();
    first.start(["/books"]);
    first.current!.rows = ["one"];
    first.set(at({ running: true, phase: "uploading", total: 3, imported: 1 }));
    expect(sent.at(-1)![0]!.rows).toEqual(["one"]);
    expect(readFileSync(file(), "utf8")).not.toContain("rows");

    const [job] = list().jobs();
    expect(job).toMatchObject({ sources: ["/books"], status: { running: false, phase: "failed", error: IMPORT_INTERRUPTED, imported: 1 } });
  });

  // @req UX-JOBS-01[parrot]
  it("shows each account only its own imports", () => {
    const imports = list();
    imports.start(["/a"]);
    imports.set(at({ phase: "done", imported: 1 }));
    user = "u2";
    expect(imports.jobs()).toEqual([]);
    user = "u1";
    expect(imports.jobs()).toHaveLength(1);
    expect(ends).toEqual([{ kind: "import", outcome: "done", name: "a" }]);
  });

  it("drops an import that had nothing to add, and keeps a stopped one without telling", () => {
    const imports = list();
    imports.start(["/a"]);
    imports.set(at({}));
    expect(imports.jobs()).toEqual([]);
    imports.start(["/a"]);
    imports.set(at({ phase: "cancelled" }));
    expect(imports.jobs()).toHaveLength(1);
    expect(ends).toEqual([]);
  });

  it("puts a resumed import back in its own card, or in a new one", () => {
    const imports = list();
    imports.start(["/a"]);
    const { id } = imports.current!;
    imports.set(at({ phase: "failed", error: IMPORT_INTERRUPTED }));
    imports.resume(id, ["/ignored"]);
    expect(imports.current).toMatchObject({ id, sources: ["/a"], finishedAt: null });
    imports.set(at({ phase: "done" }));
    imports.resume("removed-card", ["/b"]);
    expect(imports.jobs().map((job) => [job.id, job.sources])).toEqual([["removed-card", ["/b"]], [id, ["/a"]]]);
  });
});

// @req UX-JOBS-03[parrot]
describe("trying an import again", () => {
  it("reads the files that are still there, and waits for the import under way", () => {
    const here = join(dir, "bad.epub");
    writeFileSync(here, "x");
    const imports = list();
    imports.start([dir]);
    const { id } = imports.current!;
    const failures = [here, join(dir, "gone.epub")].map((name) => ({ file: name, error: "boom" }));
    imports.set(at({ phase: "done", failed: 2 }), failures);

    imports.start(["/other"]);
    imports.set(at({ running: true, phase: "uploading" }));
    expect(imports.retry(id)).toEqual({ started: false, reason: "busy" });
    imports.set(at({ phase: "done" }));

    expect(imports.retry(id)).toEqual({ started: true });
    expect(scans).toEqual([[here]]);
    expect(imports.retry(id)).toEqual({ started: false, reason: "gone" });
  });

  it("reads the whole of what a file belongs to, once", () => {
    const imports = list();
    imports.start([dir]);
    const { id } = imports.current!;
    const failures = ["1.mp3", "2.mp3"].map((name) => ({ file: join(dir, name), error: "boom", sources: [dir] }));
    imports.set(at({ phase: "done", failed: 2 }), failures);
    expect(imports.retry(id)).toEqual({ started: true });
    expect(scans).toEqual([[dir]]);
  });

  it("asks for the folder when its files are gone, and imports the one picked", async () => {
    const imports = list();
    imports.start(["/nowhere/books"]);
    const { id } = imports.current!;
    imports.set(at({ phase: "failed", error: "boom" }));
    expect(imports.jobs()[0]!.sourcesMissing).toBe(true);
    expect(imports.retry(id)).toEqual({ started: false, reason: "missing" });
    expect(await imports.findFolder(id)).toEqual({ cancelled: true });
    picked = dir;
    expect(await imports.findFolder(id)).toEqual({ started: true });
    expect(scans).toEqual([[dir]]);
  });
});
