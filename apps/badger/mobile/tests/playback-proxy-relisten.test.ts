/**
 * @test-id MOBILE-PLAYBACK-PROXY-RELISTEN-001
 * @level integration
 * @bugfix @regression-proof
 *
 * Why exists: on the Apple TV a film stopped early because the local playback server (`PlaybackHttpServer`) no longer
 * accepted connections while the app still believed it was listening. The URL the player has loaded names the port, so
 * the server must listen again on that same port. On macOS this compiles the real proxy sources with a driver
 * (fixtures/proxy-relisten) that takes the listening socket away and asks for the same URL again.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const PROXY = resolve(__dirname, "../../../../packages/mobile-media-proxy/ios/Proxy");
const DRIVER = resolve(__dirname, "fixtures/proxy-relisten/main.swift");
// CastServer and PlaybackBridge need the React Native bridge and the cast stack; the HTTP server does not.
const PROXY_SOURCES = readdirSync(PROXY)
  .filter((f) => f.endsWith(".swift") && f !== "CastServer.swift" && f !== "PlaybackBridge.swift")
  .map((f) => join(PROXY, f));

function hasSwiftc(): boolean {
  if (process.platform !== "darwin") return false;
  return spawnSync("xcrun", ["--find", "swiftc"], { stdio: "ignore" }).status === 0;
}

describe("iOS and tvOS playback proxy whose listening socket is gone", () => {
  const work = mkdtempSync(join(tmpdir(), "proxy-relisten-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it.skipIf(!hasSwiftc())(
    "answers again at the same URL after the check (real proxy, real sockets)",
    () => {
      const bin = join(work, "driver");
      execFileSync("xcrun", ["swiftc", "-O", ...PROXY_SOURCES, DRIVER, "-o", bin], { stdio: "inherit" });
      const out = execFileSync(bin, { encoding: "utf8" }).trim();
      expect(JSON.parse(out.split("\n").pop() ?? "{}")).toEqual({
        killed: 1,
        before: "segment seg-1.m4s",
        lost: null,
        after: "segment seg-1.m4s",
        healthy: "segment seg-1.m4s",
        samePort: true,
      });
    },
    300_000,
  );
});
