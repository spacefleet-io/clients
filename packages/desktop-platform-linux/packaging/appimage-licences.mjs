// REL-LIC-06: electron-builder copies six old system libraries into the AppImage's `usr/lib` (its `appimage-12.0.1`
// tool set, x64 and ia32 only) and has no option to leave any out. Electron loads libnotify at run time; no user was
// found for the others, but nothing proves them unused. So the AppImage carries their licences and links to their
// exact source, in APPIMAGE_LICENCES_DIR beside LICENSE.electron.txt. electron-builder adds the libraries after its
// afterPack hook, so only the finished AppImage can be checked (package-steps.mjs `electronBuilder`).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { writeGeneratedFile } from "./generated-files.mjs";

/** The folder at the AppImage's root that holds the texts and the notice. */
export const APPIMAGE_LICENCES_DIR = "LICENSES.appimage-libraries";
const NOTICE = "README.txt";
const TEXTS_DIR = resolve(import.meta.dirname, "appimage-licences");
const POOL = "https://archive.ubuntu.com/ubuntu/pool/main";

/**
 * The libraries, each byte for byte the file of the named Ubuntu 14.04 amd64 package. `sha256` pins that build: another
 * one has another version and source, so its entry must be redone. `texts` are files of appimage-licences/, copied
 * unchanged from the sources below.
 */
export const APPIMAGE_LIBRARIES = [
  {
    file: "libXss.so.1",
    sha256: "270fe6e4d430118793d01cac5c6081d0ea9e244cfcf510475bc779bef21b754a",
    name: "libXScrnSaver",
    package: "libxss1 1:1.2.2-1",
    licence: "MIT/X11",
    copyright: "in the licence text",
    texts: ["libXScrnSaver.txt"],
    source: [`${POOL}/libx/libxss/libxss_1.2.2.orig.tar.gz`, `${POOL}/libx/libxss/libxss_1.2.2-1.diff.gz`],
  },
  {
    file: "libXtst.so.6",
    sha256: "38f9ccb12d2c477aad85db6279afc334d9f250f613884c188ace7232b83e9b68",
    name: "libXtst",
    package: "libxtst6 2:1.2.2-1",
    licence: "MIT/X11",
    copyright: "in the licence text",
    texts: ["libXtst.txt"],
    source: [`${POOL}/libx/libxtst/libxtst_1.2.2.orig.tar.gz`, `${POOL}/libx/libxtst/libxtst_1.2.2-1.diff.gz`],
  },
  {
    file: "libappindicator.so.1",
    sha256: "033b8803f20b98e8cd56fc8e75e3a71a552f75c0cff9bd0937f3ddd6ee5d2145",
    name: "libappindicator",
    package: "libappindicator1 12.10.1+13.10.20130920-0ubuntu4",
    licence: "GPL version 3 (generate-id.c, dbus-shared.h); LGPL version 2.1 or version 3 (the rest)",
    copyright: "2009, 2010 Canonical Ltd.",
    texts: ["GPL-3.txt", "LGPL-2.1.txt", "LGPL-3.txt"],
    source: [
      `${POOL}/liba/libappindicator/libappindicator_12.10.1+13.10.20130920.orig.tar.gz`,
      `${POOL}/liba/libappindicator/libappindicator_12.10.1+13.10.20130920-0ubuntu4.diff.gz`,
    ],
  },
  {
    file: "libgconf-2.so.4",
    sha256: "ba977334112bb81f6457ee4aad833c6d5f1ff731c718073cd50777d613b23185",
    name: "GConf",
    package: "libgconf-2-4 3.2.6-0ubuntu2",
    licence: "GNU Library GPL version 2 or later",
    copyright:
      "1999-2005 Red Hat Inc.; 2000-2008 Free Software Foundation, Inc.; 2001 Sun Microsystems, Inc.; 2005 Novell, Inc; 2005 Mark McLoughlin; 2008 Matthias Clasen",
    texts: ["LGPL-2.txt"],
    source: [`${POOL}/g/gconf/gconf_3.2.6.orig.tar.xz`, `${POOL}/g/gconf/gconf_3.2.6-0ubuntu2.debian.tar.gz`],
  },
  {
    file: "libindicator.so.7",
    sha256: "3b61ae3424c4800975c1806245a2d286f6e1fc49cd9350913075c27a95f3c7a0",
    name: "libindicator",
    package: "libindicator7 12.10.2+14.04.20140402-0ubuntu1",
    licence: "GPL version 3",
    copyright: "2009-2010 Ted Gould, Canonical Ltd.",
    texts: ["GPL-3.txt"],
    source: [
      `${POOL}/libi/libindicator/libindicator_12.10.2+14.04.20140402.orig.tar.gz`,
      `${POOL}/libi/libindicator/libindicator_12.10.2+14.04.20140402-0ubuntu1.diff.gz`,
    ],
  },
  {
    file: "libnotify.so.4",
    sha256: "8f42294247a886c5a94b2a0ce1c0b65e953616d7efe8da664b3826cdeae47948",
    name: "libnotify",
    package: "libnotify4 0.7.6-1ubuntu3",
    licence: "LGPL version 2.1 or later",
    copyright: "2004-2006 Christian Hammond; 2004-2006 Mike Hearn; 2006 John Palmieri; 2010 Christian Persch; 2010 Red Hat, Inc",
    texts: ["LGPL-2.1.txt"],
    source: [`${POOL}/libn/libnotify/libnotify_0.7.6.orig.tar.xz`, `${POOL}/libn/libnotify/libnotify_0.7.6-1ubuntu3.debian.tar.gz`],
  },
];

const notice = () =>
  [
    "Third-party libraries in the AppImage",
    "",
    "The AppImage for x64 carries the libraries below in usr/lib, unchanged from the Ubuntu 14.04 packages named here.",
    "The .deb, .rpm and .pacman packages do not carry them. Each one keeps its own licence, whose text is in this folder.",
    "Its source is at the links: the original source, then Ubuntu's changes and build files.",
    ...APPIMAGE_LIBRARIES.flatMap(({ file, name, package: ubuntuPackage, licence, copyright, texts, source }) => [
      "",
      `${file} (${name})`,
      `  Package: ${ubuntuPackage}`,
      `  Licence: ${licence}`,
      `  Copyright: ${copyright}`,
      `  Text: ${texts.join(", ")}`,
      ...source.map((url) => `  Source: ${url}`),
    ]),
    "",
  ].join("\n");

/** The `linux.extraFiles` of an app's electron-builder config: the licence texts and the notice. */
export const appImageLicenceFiles = (appDir) => [
  { from: TEXTS_DIR, to: APPIMAGE_LICENCES_DIR },
  { from: writeGeneratedFile(appDir, "appimage-libraries.txt", notice()), to: `${APPIMAGE_LICENCES_DIR}/${NOTICE}` },
];

/** What the tree at `root` lacks to carry `libraries`: a licence text, or a line of the notice. */
export const missingLicenceFiles = (root, libraries = APPIMAGE_LIBRARIES) => {
  const read = (name) => {
    const path = join(root, APPIMAGE_LICENCES_DIR, name);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  const shippedNotice = read(NOTICE);
  return libraries.flatMap(({ file, texts, source }) => [
    ...texts.filter((name) => read(name).trim() === "").map((name) => `${file}: its licence text ${APPIMAGE_LICENCES_DIR}/${name} is missing`),
    ...[file, ...source].filter((line) => !shippedNotice.includes(line)).map((line) => `${file}: ${APPIMAGE_LICENCES_DIR}/${NOTICE} does not name ${line}`),
  ]);
};

/** Why the unpacked AppImage at `root` may not ship: libraries with no entry, of another build, or without their licence. */
export const appImageLicenceProblems = (root, libraries = APPIMAGE_LIBRARIES) => {
  const libDir = join(root, "usr", "lib");
  if (!existsSync(libDir)) return [];
  const files = readdirSync(libDir, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
  const packed = files.map((entry) => {
    const path = join(entry.parentPath, entry.name);
    const known = libraries.find(({ file }) => file === entry.name);
    if (!known) return { problem: `${path.slice(root.length + 1)} has no licence entry` };
    const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
    return sha256 === known.sha256 ? { known } : { problem: `${known.file} is not the recorded build (${known.package}): sha256 ${sha256}` };
  });
  return [...packed.flatMap(({ problem }) => problem ?? []), ...missingLicenceFiles(root, packed.flatMap(({ known }) => known ?? []))];
};

/** Unpacks the parts of a freshly built AppImage the check reads (its own runtime does it) and throws on any problem. */
export const checkAppImageLicences = (appImage) => {
  const dir = mkdtempSync(join(tmpdir(), "sf-appimage-"));
  try {
    for (const pattern of ["usr/lib/*", `${APPIMAGE_LICENCES_DIR}/*`]) {
      const result = spawnSync(appImage, ["--appimage-extract", pattern], { cwd: dir, encoding: "utf8" });
      if (result.error || result.status !== 0) {
        throw new Error(`cannot unpack ${pattern} of ${appImage}: ${result.error?.message ?? `${result.stdout}${result.stderr}`}`);
      }
    }
    const root = join(dir, "squashfs-root");
    if (!existsSync(root)) throw new Error(`cannot unpack ${appImage}: it wrote no squashfs-root`);
    const problems = appImageLicenceProblems(root);
    if (problems.length > 0) {
      throw new Error(`${appImage} may not ship (REL-LIC-06):\n  ${problems.join("\n  ")}\nRecord each library in packages/desktop-platform-linux/packaging/appimage-licences.mjs`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
