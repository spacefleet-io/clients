/**
 * REL-LIC-06: electron-builder adds its own copies of a few system libraries to the AppImage (`usr/lib`), under
 * LGPL, GPL and X11 licences. The AppImage carries their texts and says where their source is, and a build that packs
 * a library nobody recorded, or another build of a recorded one, stops.
 */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { APPIMAGE_LICENCES_DIR, appImageLicenceProblems, checkAppImageLicences } from "../packaging/appimage-licences.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** An unpacked AppImage holding `files`. */
const unpacked = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "sf-appimage-licences-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
};

const libraries = [
  {
    file: "libknown.so.1",
    sha256: createHash("sha256").update("known").digest("hex"),
    name: "libknown",
    package: "libknown1 1.0-1",
    licence: "MIT",
    copyright: "Somebody",
    texts: ["libknown.txt"],
    source: ["https://example.org/libknown_1.0.tar.gz"],
  },
];
const licensed = {
  "usr/lib/libknown.so.1": "known",
  [`${APPIMAGE_LICENCES_DIR}/README.txt`]: "libknown.so.1 https://example.org/libknown_1.0.tar.gz",
  [`${APPIMAGE_LICENCES_DIR}/libknown.txt`]: "MIT",
};

// @req REL-LIC-06[badger-desktop,parrot,dodo]
describe("@req REL-LIC-06[badger-desktop,parrot,dodo] the licences of the libraries an AppImage packs", () => {
  it("accepts recorded libraries with their texts, and an AppImage that packs none", () => {
    expect(appImageLicenceProblems(unpacked(licensed), libraries)).toEqual([]);
    expect(appImageLicenceProblems(unpacked({ AppRun: "" }), libraries)).toEqual([]);
  });

  it("refuses a library with no licence entry, wherever it is in usr/lib", () => {
    const root = unpacked({ ...licensed, "usr/lib/x64/libnew.so.2": "new" });
    expect(appImageLicenceProblems(root, libraries)).toEqual([expect.stringContaining("x64/libnew.so.2")]);
  });

  it("refuses another build of a recorded library: its version and source are no longer the recorded ones", () => {
    const root = unpacked({ ...licensed, "usr/lib/libknown.so.1": "rebuilt" });
    expect(appImageLicenceProblems(root, libraries)).toEqual([expect.stringContaining("libknown.so.1")]);
  });

  it("refuses a missing or empty licence text, and a notice that leaves the source out", () => {
    const withoutText = { ...licensed, [`${APPIMAGE_LICENCES_DIR}/libknown.txt`]: "" };
    expect(appImageLicenceProblems(unpacked(withoutText), libraries)).toEqual([expect.stringContaining("libknown.txt")]);
    const withoutSource = { ...licensed, [`${APPIMAGE_LICENCES_DIR}/README.txt`]: "libknown.so.1" };
    expect(appImageLicenceProblems(unpacked(withoutSource), libraries)).toEqual([expect.stringContaining("README.txt")]);
  });

  /** A stand-in for the AppImage's own unpacking, which writes `squashfs-root` in the current folder. */
  const appImage = (body: string) => {
    const path = join(unpacked({ "Fake.AppImage": `#!/bin/sh\n${body}\n` }), "Fake.AppImage");
    chmodSync(path, 0o755);
    return path;
  };

  it("fails a build whose AppImage packs an unrecorded library, or cannot be unpacked", () => {
    const packsOne = appImage("mkdir -p squashfs-root/usr/lib && echo new > squashfs-root/usr/lib/libnew.so.2");
    expect(() => checkAppImageLicences(packsOne)).toThrow(/libnew\.so\.2/);
    expect(() => checkAppImageLicences(appImage("exit 1"))).toThrow(/unpack/);
    expect(() => checkAppImageLicences(appImage("exit 0"))).toThrow(/unpack/);
  });
});
