/**
 * @test-id PARROT-DESKTOP-ORIGINAL-CONVERSION-001
 * @level unit (the wiring with a stand-in engine; source read of the main process)
 * @req PAR-FMT-01[parrot]
 * Why: the conversion itself is covered in `packages/parrot-core/tests/convertOriginals.test.ts`; this pins what the
 * desktop gives it: the pass runs only with `splitOriginals` on, its pieces are stored as an import's (namespace
 * media, role source, declared bytes), SFV1 with the library key both ways, a publish that failed rejects, an import
 * starting and the sign-out stop it, and the sign-out removes what this computer remembered.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ParrotChunkReads, ParrotOriginalConversionArgs, ParrotOriginalConversionReport } from "@space/parrot-core";
import { createOriginalConversion, type OriginalConversionDeps, type OriginalConversionUploadOptions } from "../src/main/originalConversion";

const T = "[original-conversion-wiring]";
const REPORT: ParrotOriginalConversionReport = { candidates: 1, converted: 1, skipped: 0, failed: 0, removed: 0, stopped: false };
const KEY = randomBytes(32).toString("base64");

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "parrot-convert-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The wiring with a stand-in engine that records its args and waits until told to end (or stopped). */
const harness = (over: Partial<OriginalConversionDeps> = {}) => {
  const lines: string[] = [];
  const waiters: Array<{ prefix: string; times: number; resolve: () => void }> = [];
  const count = (prefix: string) => lines.filter((l) => l.startsWith(prefix)).length;
  const logged = (text: string) => {
    lines.push(text);
    for (const waiter of waiters) if (count(waiter.prefix) >= waiter.times) waiter.resolve();
  };
  /** Resolves once `times` lines starting with `prefix` were logged (now or later). */
  const line = (prefix: string, times = 1) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    if (count(prefix) >= times) resolve();
    else waiters.push({ prefix, times, resolve });
    return promise;
  };
  const uploads: Array<{ token: string; rawKey: string; options: OriginalConversionUploadOptions }> = [];
  const runs: ParrotOriginalConversionArgs[] = [];
  let finish: (() => void) | null = null;
  const conversion = createOriginalConversion({
    session: () => ({ token: "tok", key: KEY }),
    meta: async () => ({ splitOriginals: true }),
    current: async () => true,
    freeBytes: async () => null,
    query: () => () => [],
    download: async () => new Uint8Array(),
    upload: async (token, rawKey, _sealed, options) => {
      uploads.push({ token, rawKey, options });
      return `media/${options.placementId}/${rawKey}`;
    },
    deleteObjects: async () => {},
    reads: {} as ParrotChunkReads,
    whenFree: async () => {},
    publish: async () => true,
    memoryFile: path.join(dir, "parrot-convert.json"),
    clientType: "parrot-desktop",
    newId: () => "id",
    now: () => 0,
    log: logged,
    fail: (text) => logged(`FAIL ${text}`),
    run: (args) => {
      runs.push(args);
      const { promise, resolve, reject } = Promise.withResolvers<ParrotOriginalConversionReport>();
      finish = () => resolve(REPORT);
      args.signal?.addEventListener("abort", () => reject(args.signal?.reason));
      logged("TEST engine running");
      return promise;
    },
    ...over,
  });
  return { conversion, lines, line, uploads, runs, end: () => finish?.() };
};

describe("Parrot desktop: the split-originals conversion wiring", () => {
  it("does not run while the library meta has splitOriginals and moveStoredNames off", async () => {
    console.info(T, "phase: both false");
    const h = harness({ meta: async () => ({ splitOriginals: false, moveStoredNames: false }) });
    h.conversion.start();
    await h.line("[parrot-convert] skipped");
    expect(h.runs).toHaveLength(0);
    expect(h.lines).toContain("[parrot-convert] skipped: splitOriginals and moveStoredNames off");
    console.info(T, "phase: no library loaded");
    const none = harness({ session: () => null });
    none.conversion.start();
    await none.line("[parrot-convert] not started");
    expect(none.runs).toHaveLength(0);
  });

  it("stores each piece as an import does and seals/opens SFV1 with the library key", async () => {
    const h = harness();
    h.conversion.start();
    await h.line("TEST engine running");
    expect(h.runs).toHaveLength(1);
    const args = h.runs[0]!;
    console.info(T, "phase: upload options");
    await expect(args.upload("f1/split-a-00000", new Uint8Array([1]), { placementId: "p1", declaredBytes: 42 })).resolves.toBe("media/p1/f1/split-a-00000");
    expect(h.uploads).toEqual([
      {
        token: "tok",
        rawKey: "f1/split-a-00000",
        options: { objectNamespace: "media", contentType: "application/octet-stream", counting: { role: "source", declaredBytes: 42 }, placementId: "p1", clientType: "parrot-desktop" },
      },
    ]);
    console.info(T, "phase: seal then open gives the bytes back");
    const plain = new Uint8Array([9, 8, 7, 6]);
    const sealed = await args.seal(plain);
    expect(Buffer.from(sealed.subarray(0, 4)).toString("latin1")).toBe("SFV1");
    expect([...(await args.open(sealed))]).toEqual([...plain]);
    h.end();
    await h.line("[parrot-convert] pass ended");
    expect(h.lines.some((line) => line.startsWith("[parrot-convert] pass ended"))).toBe(true);
  });

  // @req PRIV-SRV-07[parrot]
  it("with only the move on, runs without cutting, and stops moving once the server says off or the key changed", async () => {
    let moveStoredNames = true;
    let at = 0;
    let key = KEY;
    const h = harness({
      session: () => ({ token: "tok", key }),
      meta: async () => ({ splitOriginals: false, moveStoredNames }),
      current: async () => false,
      freeBytes: async () => 123,
      now: () => at,
    });
    h.conversion.start();
    await h.line("TEST engine running");
    const args = h.runs[0]!;
    expect(args.split).toBe(false);
    expect(await args.moveNames!()).toBe(true);
    expect(await args.current!()).toBe(false);
    expect(await args.freeBytes!()).toBe(123);
    console.info(T, "phase: turned off on the server, seen within a minute");
    moveStoredNames = false;
    at += 60_000;
    expect(await args.moveNames!()).toBe(false);
    console.info(T, "phase: on again, but the library key was replaced");
    moveStoredNames = true;
    at += 60_000;
    expect(await args.moveNames!()).toBe(true);
    key = randomBytes(32).toString("base64");
    expect(await args.moveNames!()).toBe(false);
  });

  it("rejects a publish that did not go through, and passes the plan's rebase along", async () => {
    let published = 0;
    const h = harness({
      publish: async (rebase) => {
        await rebase(() => []);
        published++;
        return published > 1;
      },
    });
    h.conversion.start();
    await h.line("TEST engine running");
    const rebase = async () => [];
    console.info(T, "phase: publish fails then succeeds");
    await expect(h.runs[0]!.publish(rebase)).rejects.toThrow(/could not be published/);
    await expect(h.runs[0]!.publish(rebase)).resolves.toBeUndefined();
  });

  it("stops at an import start and starts again after it, without two passes at once", async () => {
    const h = harness();
    h.conversion.start();
    await h.line("TEST engine running");
    console.info(T, "phase: import starts");
    h.conversion.stop("an import started");
    expect(h.runs[0]!.signal?.aborted).toBe(true);
    expect(h.conversion.running).toBe(false);
    await h.line("[parrot-convert] pass stopped");
    expect(h.lines).toContain("[parrot-convert] pass stopped: an import started");
    expect(h.lines.some((line) => line.startsWith("FAIL"))).toBe(false);
    console.info(T, "phase: import ended, pass again");
    h.conversion.start();
    h.conversion.start();
    await h.line("TEST engine running", 2);
    expect(h.runs).toHaveLength(2);
    expect(h.runs[1]!.signal?.aborted).toBe(false);
  });

  it("at sign-out stops the pass and removes what it remembered; a damaged memory reads as none", async () => {
    const h = harness();
    h.conversion.start();
    await h.line("TEST engine running");
    const args = h.runs[0]!;
    console.info(T, "phase: memory round trip");
    await args.memory.write({ pending: { f1: { attempt: "a", oldKeys: ["o"], newKeys: ["n"] } }, skipped: { f2: "unsupported" } });
    expect(await args.memory.read()).toEqual({ pending: { f1: { attempt: "a", oldKeys: ["o"], newKeys: ["n"] } }, skipped: { f2: "unsupported" } });
    const file = path.join(dir, "parrot-convert.json");
    writeFileSync(file, "{\"pending\":");
    expect(await args.memory.read()).toBeNull();
    console.info(T, "phase: sign-out");
    h.conversion.forget();
    expect(args.signal?.aborted).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it("a pass stopped by the sign-out cannot write its memory back for the next account", async () => {
    const h = harness();
    h.conversion.start();
    await h.line("TEST engine running");
    const signedOut = h.runs[0]!;
    const file = path.join(dir, "parrot-convert.json");
    console.info(T, "phase: sign-out, then the stopping pass writes");
    h.conversion.forget();
    await signedOut.memory.write({ pending: { f1: { attempt: "a", oldKeys: ["o"], newKeys: ["n"] } }, skipped: {} });
    expect(existsSync(file)).toBe(false);
    expect(h.lines).toContain("[parrot-convert] memory not written: signed out");
    console.info(T, "phase: the next account's pass still remembers");
    h.conversion.start();
    await h.line("TEST engine running", 2);
    await h.runs[1]!.memory.write({ pending: {}, skipped: { f2: "unsupported" } });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ pending: {}, skipped: { f2: "unsupported" } });
  });
});

describe("Parrot desktop: where the main process runs and stops the conversion", () => {
  const source = readFileSync(path.resolve(import.meta.dirname, "../src/main/index.ts"), "utf8");
  const body = (name: string) => {
    const start = source.indexOf(`const ${name} = `);
    const text = start < 0 ? "" : source.slice(start, source.indexOf("\n};\n", start) + 3);
    console.info(T, `${name}: ${text.length} chars`);
    return text;
  };

  it("starts after the library loads, stops at an import start and at sign-out", () => {
    expect(body("loadLibrary")).toContain("originalConversion.start();");
    expect(body("scanImport")).toContain('originalConversion.stop("an import started");');
    expect((source.match(/originalConversion\.stop\("an import started"\);/g) ?? []).length).toBe(2);
    expect(body("resetToSignIn")).toContain("originalConversion.forget();");
    console.info(T, "phase: a scan ending in review (or stopped, or failed) restarts the pass");
    const scanEnd = body("scanImport").split("} finally {")[1] ?? "";
    expect(scanEnd).toMatch(/if \(importRun === run\) \{[\s\S]*if \(!importAbort\.signal\.aborted\) originalConversion\.start\(\);/);
    expect(body("scanImport")).not.toMatch(/catch \(error\) \{[\s\S]*originalConversion\.start\(\);[\s\S]*\} finally \{/);
    expect(source).toContain('whenFree: () => songStartHold.whenFree("parrot-convert")');
    // The pass reads media keys: a `library` session is refused them (library_purpose_key_forbidden), `export` is not.
    expect(body("originalConversion")).toMatch(/download: .*purpose: "export"/);
  });
});
