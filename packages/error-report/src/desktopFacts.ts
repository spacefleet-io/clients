/**
 * REL-LOG-06: the facts about the computer an opted-in report of a desktop app (Badger, Parrot) carries, read in its
 * main process: architecture, install kind, OS version, Linux distribution, UI language, free memory and disk, and the
 * mpv and ffmpeg versions the app runs. Each is a fixed word, a version or a coarse size, never a path, a name or an
 * address; the scrubber checks each again when a report is made. Main-process only (`node:fs`).
 */
import { readFileSync, statfsSync } from "node:fs";
import { freemem } from "node:os";
import { join } from "node:path";
import { linuxInstallSource } from "@space/shared/installSource";
import { setReportDetail, sizeBucket } from "./reportDetails";

const DETAIL = /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,47}$/;

/**
 * Free text (an os-release name, a system version) as a fact the scrubber keeps: other characters become spaces,
 * 48 characters at most. Versions stay whole (`10.0.26100`, Tumbleweed's `20241201`): the scrubber lets numbers
 * through for system facts.
 */
export const detailWords = (text: string): string | undefined => {
  const value = text.replace(/[^A-Za-z0-9 ._+()-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 48).trim();
  return DETAIL.test(value) ? value : undefined;
};

/** One `KEY=value` of an os-release file, unquoted (os-release(5): shell-style, single or double quotes). */
const osReleaseField = (text: string, key: string): string | undefined => {
  const line = text.split("\n").find((row) => row.trimStart().startsWith(`${key}=`));
  if (!line) return undefined;
  return line.slice(line.indexOf("=") + 1).trim().replace(/^(["'])(.*)\1$/, "$2").trim() || undefined;
};

/**
 * The Linux distribution from an os-release file, as `NAME VERSION_ID` ("Ubuntu 24.04", "openSUSE Tumbleweed
 * 20241201"); a rolling release without a VERSION_ID gives its NAME alone ("Arch Linux"). Nothing without a NAME.
 */
export const distroFromOsRelease = (text: string): string | undefined => {
  const name = osReleaseField(text, "NAME");
  if (!name) return undefined;
  const version = osReleaseField(text, "VERSION_ID");
  return detailWords(version ? `${name} ${version}` : name);
};

/**
 * Where the host's os-release is: inside a Flatpak `/etc/os-release` is the runtime's, so the host's copy the sandbox
 * exposes (`/run/host/os-release`) comes first; then the two standard places (os-release(5)).
 */
export const OS_RELEASE_PATHS = ["/run/host/os-release", "/etc/os-release", "/usr/lib/os-release"] as const;

/** A text file, nothing when it cannot be read. */
export const readTextFile = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/** The first os-release of {@link OS_RELEASE_PATHS} there is. */
export const readOsRelease = (read: (path: string) => string | undefined = readTextFile): string | undefined => {
  for (const path of OS_RELEASE_PATHS) {
    const text = read(path);
    if (text !== undefined) return text;
  }
  return undefined;
};

/** The desktop systems, as `@space/desktop-shell` names them. */
export type DesktopFactsSystem = "linux" | "windows" | "macos";

/**
 * How this copy was installed: `dev` unpackaged; the installer on Windows (`nsis`) and macOS (`dmg`); on Linux
 * `flatpak` or `appimage` from the environment (as REL-CD-29 tells the API), else the system package electron-builder
 * names in `resources/package-type` (`deb`, `rpm`, `pacman`), `system` without one.
 */
export const installKindOf = (build: {
  packaged: boolean;
  os: DesktopFactsSystem;
  env: Readonly<Record<string, string | undefined>>;
  packageType: () => string | undefined;
}): string => {
  if (!build.packaged) return "dev";
  if (build.os === "windows") return "nsis";
  if (build.os === "macos") return "dmg";
  const source = linuxInstallSource(build.env);
  if (source !== "system") return source;
  const type = build.packageType()?.trim();
  return type === "deb" || type === "rpm" || type === "pacman" ? type : "system";
};

/** The version token after `name` (and an optional `version`) on a tool's first line, `v`/`n` prefix dropped. */
const toolVersionOf = (name: string, output: string): string | undefined => {
  const firstLine = output.split("\n", 1)[0]!.trim();
  const token = new RegExp(`^${name}\\s+(?:version\\s+)?(\\S+)`, "i").exec(firstLine)?.[1];
  if (!token) return undefined;
  const dotted = /^[vn]?(\d+(?:\.\d+)+)/i.exec(token)?.[1];
  return dotted ?? detailWords(token);
};

/** `mpv --version`'s version: "mpv 0.39.0 Copyright …" → `0.39.0`, a git build "mpv v0.38.0-617-g1a2b3c4" → `0.38.0`. */
export const mpvVersionOf = (output: string): string | undefined => toolVersionOf("mpv", output);

/**
 * `ffmpeg -version`'s version: "ffmpeg version 7.1.1 Copyright …" → `7.1.1`, "n7.1" → `7.1`, a Windows build
 * "7.1.1-full_build-www.gyan.dev" → `7.1.1`; a git master build keeps its token ("N-118000-g1a2b3c4d5e").
 */
export const ffmpegVersionOf = (output: string): string | undefined => toolVersionOf("ffmpeg", output);

/**
 * Sets the `mpv` or `ffmpeg` fact from one run of the tool: `probe` is started now (call this off the start path, in
 * the background) and its output's version is kept for every later report; nothing until it is known, nothing when the
 * run fails. Resolves when the probe is over; never rejects.
 */
export const probeToolVersion = async (
  key: "mpv" | "ffmpeg",
  probe: () => Promise<string | null | undefined>,
  parse: (output: string) => string | undefined,
): Promise<void> => {
  let version: string | undefined;
  setReportDetail(key, () => version);
  try {
    const output = await probe();
    version = output ? parse(output) : undefined;
  } catch {
    // A tool that cannot be run leaves its fact out.
  }
};

const once = <T>(read: () => T): (() => T) => {
  let done = false;
  let value: T;
  return () => {
    if (!done) {
      value = read();
      done = true;
    }
    return value;
  };
};

export type DesktopFactsDeps = {
  os: DesktopFactsSystem;
  arch: string;
  packaged: boolean;
  env: Readonly<Record<string, string | undefined>>;
  /** Electron's `process.resourcesPath` (`package-type` lives there). */
  resourcesPath: string;
  /** The app's data directory: its disk's free space is reported. */
  dataDir: string;
  /** Electron's `process.getSystemVersion()`. */
  systemVersion: () => string;
  /** The UI language the user sees. */
  language: () => string | undefined;
  readText?: (path: string) => string | undefined;
  freeMemory?: () => number;
  freeDisk?: (dir: string) => number;
};

/**
 * Sets the facts every desktop app reports. Nothing is read now: each fact is read when a report is made, the fixed
 * ones (install, OS version, distribution) only the first time. The app adds its own `job` (and tool versions).
 */
export const setDesktopReportDetails = (deps: DesktopFactsDeps): void => {
  const read = deps.readText ?? readTextFile;
  const freeMemory = deps.freeMemory ?? freemem;
  const freeDisk =
    deps.freeDisk ??
    ((dir: string) => {
      const stats = statfsSync(dir);
      return stats.bavail * stats.bsize;
    });
  setReportDetail("arch", deps.arch);
  setReportDetail("install", once(() => installKindOf({ ...deps, packageType: () => read(join(deps.resourcesPath, "package-type")) })));
  setReportDetail("os_version", once(() => detailWords(deps.systemVersion())));
  setReportDetail("distro", deps.os === "linux" ? once(() => {
    const text = readOsRelease(read);
    return text ? distroFromOsRelease(text) : undefined;
  }) : undefined);
  setReportDetail("language", deps.language);
  setReportDetail("memory_free", () => sizeBucket(freeMemory()));
  setReportDetail("disk_free", () => sizeBucket(freeDisk(deps.dataDir)));
};
