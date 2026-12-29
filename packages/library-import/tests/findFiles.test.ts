/**
 * @test-id LIBRARY-IMPORT-FIND-FILES-001
 * @level unit (real folders)
 * @why PAR-UP-01, DODO-ADD-01: a picked folder must give every file the app imports once, in a stable order, and nothing
 *      else; an unreadable folder or a symlink loop must not stop or repeat the walk.
 * @covers packages/library-import/src/findFiles.ts
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { findFiles } from "../src/findFiles";

const isSong = (file: string) => /\.(mp3|flac|ogg|wav)$/i.test(file);

describe("findFiles", () => {
  let root: string;

  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "library-import-walk-"));
    const files = [
      "Linnet Park/Meltway/01 - Forecast.mp3",
      "Linnet Park/Meltway/13 - Nook.flac",
      "Linnet Park/Meltway/cover.jpg",
      "Linnet Park/Meltway/eac.log",
      "Linnet Park/Meltway/Meltway.cue",
      "Linnet Park/Meltway/13 - Nook.lrc",
      "Linnet Park/Hollow Signal/03 - Paperboat.OGG",
      "Linnet Park/Hollow Signal/.hidden.mp3",
      ".Trash/deleted.mp3",
      "loose.wav",
      "readme.txt",
    ];
    for (const rel of files) {
      const full = path.join(root, rel);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, "not really audio");
    }
  });

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("walks folders, keeps only accepted files, skips hidden entries, and sorts", async () => {
    const skipped: Array<[string, string]> = [];
    const found = await findFiles([root], isSong, (entry, reason) => skipped.push([entry, reason]));
    expect(found.map((file) => path.relative(root, file))).toEqual(
      [
        "Linnet Park/Hollow Signal/03 - Paperboat.OGG",
        "Linnet Park/Meltway/01 - Forecast.mp3",
        "Linnet Park/Meltway/13 - Nook.flac",
        "loose.wav",
      ]
        .map((rel) => path.join(root, rel))
        .sort()
        .map((file) => path.relative(root, file))
    );
    expect(found.every((file) => path.isAbsolute(file))).toBe(true);
    expect(skipped).toEqual([]);
  });

  it("accepts files and overlapping roots, lists each file once, and reports missing roots", async () => {
    const nook = path.join(root, "Linnet Park/Meltway/13 - Nook.flac");
    const missing = path.join(root, "does-not-exist");
    const skipped: Array<[string, string]> = [];
    const found = await findFiles(
      [nook, path.join(root, "Linnet Park/Meltway"), path.join(root, "Linnet Park/Meltway/cover.jpg"), missing],
      isSong,
      (entry, reason) => skipped.push([entry, reason])
    );
    expect(found).toEqual([path.join(root, "Linnet Park/Meltway/01 - Forecast.mp3"), nook]);
    expect(skipped.map(([entry]) => entry)).toEqual([missing]);
    expect(skipped[0]![1]).toContain("ENOENT");
  });

  it("reports an unreadable folder and keeps walking", async () => {
    if (process.platform === "win32" || process.getuid?.() === 0) {
      return;
    }
    const locked = path.join(root, "Locked");
    await fs.mkdir(locked, { recursive: true });
    await fs.writeFile(path.join(locked, "song.mp3"), "x");
    await fs.chmod(locked, 0o000);
    try {
      const skipped: Array<[string, string]> = [];
      const found = await findFiles([root], isSong, (entry, reason) => skipped.push([entry, reason]));
      expect(skipped.map(([entry]) => entry)).toEqual([locked]);
      expect(found).toContain(path.join(root, "loose.wav"));
      expect(found.some((file) => file.startsWith(locked))).toBe(false);
    } finally {
      await fs.chmod(locked, 0o755);
      await fs.rm(locked, { recursive: true, force: true });
    }
  });

  // @bugfix @regression-proof: a symlink back to an ancestor folder made the walk recurse until the path grew too
  // long, listing every song once per loop level (hundreds of duplicate paths for the import to hash).
  it("walks each real folder once, even through a symlink loop or a second link to the same folder", async () => {
    const loopRoot = await fs.mkdtemp(path.join(os.tmpdir(), "library-import-walk-"));
    try {
      const album = path.join(loopRoot, "Linnet Park", "Meltway");
      await fs.mkdir(album, { recursive: true });
      await fs.writeFile(path.join(album, "13 - Nook.mp3"), "x");
      try {
        await fs.symlink(loopRoot, path.join(album, "back-to-root"), "dir");
        await fs.symlink(album, path.join(loopRoot, "Meltway shortcut"), "dir");
      } catch {
        // This system cannot create directory symlinks.
        return;
      }
      const skipped: Array<[string, string]> = [];
      const found = await findFiles([loopRoot], isSong, (entry, reason) => skipped.push([entry, reason]));
      expect(found).toHaveLength(1);
      expect(path.basename(found[0]!)).toBe("13 - Nook.mp3");
      expect(skipped).toEqual([]);
    } finally {
      await fs.rm(loopRoot, { recursive: true, force: true });
    }
  });
});
