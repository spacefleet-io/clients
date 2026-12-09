/**
 * @test-id error-report-desktop-facts
 * @level unit
 *
 * REL-LOG-06: an opted-in report of a desktop app (Badger, Parrot) carries the facts of the computer it ran on, each a
 * fixed word, a version or a coarse size, read only when a report is made, and the mpv/ffmpeg versions probed once.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  detailWords,
  distroFromOsRelease,
  ffmpegVersionOf,
  installKindOf,
  mpvVersionOf,
  probeToolVersion,
  readOsRelease,
  setDesktopReportDetails,
  type DesktopFactsDeps,
} from "../src/desktopFacts";
import { prepareReport, REPORT_DETAIL_KEYS, setReportDetail, setReportTrail } from "../src/reportDetails";

const P = "[desktop-facts]";
const APPS = "[badger-desktop,parrot]";

type Sent = { contexts?: Record<string, Record<string, unknown>> };
const factsOf = (): Record<string, unknown> | undefined =>
  (prepareReport({ level: "error", exception: { values: [{ type: "Error", value: "LIBRARY_NOT_READY" }] } }) as Sent | null)?.contexts
    ?.spacefleet;

afterEach(() => {
  setReportTrail(undefined);
  for (const key of REPORT_DETAIL_KEYS) setReportDetail(key, undefined);
});

describe(`@req REL-LOG-06${APPS} the Linux distribution comes from os-release`, () => {
  it.each([
    ['NAME="Ubuntu"\nVERSION_ID="24.04"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n', "Ubuntu 24.04"],
    ["NAME='Fedora Linux'\nVERSION_ID='41'\n", "Fedora Linux 41"],
    ['NAME="Arch Linux"\nID=arch\nBUILD_ID=rolling\n', "Arch Linux"],
    ['NAME="openSUSE Tumbleweed"\nVERSION_ID="20241201"\n', "openSUSE Tumbleweed 20241201"],
    ['PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"\n', "Debian GNU Linux 12"],
    ['ID=nameless\nVERSION_ID="1"\n', undefined],
    ["", undefined],
  ])("%j → %j", (text, expected) => {
    const distro = distroFromOsRelease(text);
    console.info(`${P} phase=distro got=${JSON.stringify(distro)}`);
    expect(distro).toBe(expected);
  });

  it("reads the host's os-release first (a Flatpak's /etc is the runtime's), then the standard places", () => {
    const asked: string[] = [];
    const files: Record<string, string> = { "/etc/os-release": "NAME=Host", "/usr/lib/os-release": "NAME=Fallback" };
    const text = readOsRelease((path) => {
      asked.push(path);
      return files[path];
    });
    console.info(`${P} phase=os-release asked=${asked.join(",")}`);
    expect(asked).toEqual(["/run/host/os-release", "/etc/os-release"]);
    expect(text).toBe("NAME=Host");
    expect(readOsRelease((path) => (path === "/run/host/os-release" ? "NAME=Flatpak host" : "NAME=Runtime"))).toBe("NAME=Flatpak host");
    expect(readOsRelease(() => undefined)).toBeUndefined();
  });
});

describe(`@req REL-LOG-06${APPS} free text becomes a fact the scrubber keeps`, () => {
  it("keeps versions, collapses other characters, caps the length", () => {
    expect(detailWords("10.0.26100")).toBe("10.0.26100");
    expect(detailWords("Darwin  Kernel\tVersion")).toBe("Darwin Kernel Version");
    expect(detailWords("a".repeat(60))).toBe("a".repeat(48));
    expect(detailWords("///")).toBeUndefined();
  });
});

describe(`@req REL-LOG-06${APPS} the install kind`, () => {
  const linux = (env: Record<string, string | undefined>, packageType?: string) =>
    installKindOf({ packaged: true, os: "linux", env, packageType: () => packageType });

  it("names each way the app is installed", () => {
    const kinds = {
      dev: installKindOf({ packaged: false, os: "linux", env: { APPIMAGE: "/x" }, packageType: () => "deb" }),
      windows: installKindOf({ packaged: true, os: "windows", env: {}, packageType: () => undefined }),
      macos: installKindOf({ packaged: true, os: "macos", env: {}, packageType: () => undefined }),
      flatpak: linux({ FLATPAK_ID: "com.spacefleet.Badger" }, "deb"),
      appimage: linux({ APPIMAGE: "/home/someone/Badger.AppImage" }, "deb"),
      deb: linux({}, "deb\n"),
      rpm: linux({}, "rpm"),
      pacman: linux({}, "pacman"),
      unknown: linux({}, "snap"),
      none: linux({}),
    };
    console.info(`${P} phase=install kinds=${JSON.stringify(kinds)}`);
    expect(kinds).toEqual({
      dev: "dev",
      windows: "nsis",
      macos: "dmg",
      flatpak: "flatpak",
      appimage: "appimage",
      deb: "deb",
      rpm: "rpm",
      pacman: "pacman",
      unknown: "system",
      none: "system",
    });
  });
});

describe(`@req REL-LOG-06${APPS} the mpv and ffmpeg versions`, () => {
  it.each([
    ["mpv 0.39.0 Copyright © 2000-2024 mpv/MPlayer/mplayer2 projects\n built on …", "0.39.0"],
    ["mpv v0.38.0-617-g1a2b3c4 Copyright © 2000-2024", "0.38.0"],
  ])("mpv %j → %j", (output, expected) => {
    expect(mpvVersionOf(output)).toBe(expected);
  });

  it.each([
    ["ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers\nbuilt with gcc", "7.1.1"],
    ["ffmpeg version n7.1 Copyright (c) 2000-2024", "7.1"],
    ["ffmpeg version 7.1.1-full_build-www.gyan.dev Copyright (c) 2000-2025", "7.1.1"],
    ["ffmpeg version N-118000-g1a2b3c4d5e-20241201 Copyright", "N-118000-g1a2b3c4d5e-20241201"],
  ])("ffmpeg %j → %j", (output, expected) => {
    expect(ffmpegVersionOf(output)).toBe(expected);
  });

  it("gives nothing for output that is not the tool's", () => {
    expect(mpvVersionOf("bash: mpv: command not found")).toBeUndefined();
    expect(ffmpegVersionOf("")).toBeUndefined();
  });

  it("reports the probed version once the one run is over, nothing before", async () => {
    const gate = Promise.withResolvers<string>();
    let runs = 0;
    const probed = probeToolVersion(
      "mpv",
      () => {
        runs += 1;
        return gate.promise;
      },
      mpvVersionOf,
    );
    const before = factsOf()?.mpv;
    gate.resolve("mpv 0.39.0 Copyright");
    await probed;
    const after = [factsOf()?.mpv, factsOf()?.mpv];
    console.info(`${P} phase=probe before=${String(before)} after=${after.join(",")} runs=${runs}`);
    expect(before).toBeUndefined();
    expect(after).toEqual(["0.39.0", "0.39.0"]);
    expect(runs).toBe(1);
  });

  it("leaves the fact out when the tool cannot be run", async () => {
    await expect(probeToolVersion("ffmpeg", () => Promise.reject(new Error("ENOENT")), ffmpegVersionOf)).resolves.toBeUndefined();
    await probeToolVersion("mpv", () => Promise.resolve(null), mpvVersionOf);
    const facts = factsOf();
    console.info(`${P} phase=probe-failed facts=${JSON.stringify(facts)}`);
    expect(facts?.ffmpeg).toBeUndefined();
    expect(facts?.mpv).toBeUndefined();
  });
});

describe(`@req REL-LOG-06${APPS} the facts travel with a report`, () => {
  const GB = 1024 ** 3;
  const deps = (over: Partial<DesktopFactsDeps> = {}) => {
    const reads: string[] = [];
    const base: DesktopFactsDeps = {
      os: "linux",
      arch: "x64",
      packaged: true,
      env: {},
      resourcesPath: "/opt/Badger/resources",
      dataDir: "/home/someone/.config/Badger",
      systemVersion: () => "6.12.1-arch1-1",
      language: () => "fr",
      readText: (path) => {
        reads.push(path);
        if (path === "/opt/Badger/resources/package-type") return "pacman";
        if (path === "/etc/os-release") return 'NAME="Arch Linux"\n';
        return undefined;
      },
      freeMemory: () => 3 * GB,
      freeDisk: () => 40 * GB,
      ...over,
    };
    return { reads, deps: base };
  };

  it("reads nothing until a report is made, then sets every fact", () => {
    const { reads, deps: d } = deps();
    setDesktopReportDetails(d);
    const readBefore = reads.length;
    const facts = factsOf();
    console.info(`${P} phase=facts readBefore=${readBefore} facts=${JSON.stringify(facts)}`);
    expect(readBefore).toBe(0);
    expect(facts).toEqual({
      arch: "x64",
      install: "pacman",
      os_version: "6.12.1-arch1-1",
      distro: "Arch Linux",
      language: "fr",
      memory_free: "under 4 GB",
      disk_free: "over 32 GB",
    });
    const readsOnce = reads.length;
    factsOf();
    expect(reads.length).toBe(readsOnce);
  });

  it("gives no distribution off Linux and leaves out a fact that cannot be read", () => {
    const { reads, deps: d } = deps({
      os: "macos",
      arch: "arm64",
      systemVersion: () => "15.2.0",
      freeDisk: () => {
        throw new Error("EACCES");
      },
    });
    setDesktopReportDetails(d);
    const facts = factsOf();
    console.info(`${P} phase=facts-macos facts=${JSON.stringify(facts)}`);
    expect(facts).toEqual({ arch: "arm64", install: "dmg", os_version: "15.2.0", language: "fr", memory_free: "under 4 GB" });
    expect(reads.some((path) => path.includes("os-release"))).toBe(false);
  });
});
