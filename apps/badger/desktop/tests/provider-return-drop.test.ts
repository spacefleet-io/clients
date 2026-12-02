/**
 * ACCT-SIGNIN-05 on Windows: Badger's single-instance message gives up on a window that has not answered for 5 s, so a
 * `badger://auth/provider` link the browser hands to a second launch while Badger's main thread is busy was lost (the
 * same failure as Parrot's in CI job 152748, #5851). The second launch drops the link in userData before taking the
 * lock, and the running Badger picks it up once its main thread is free. The order is checked on the source of
 * src/main/index.ts (the module runs Electron at import).
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, describe, expect, it } from "vitest";

import { dropProviderReturn, providerReturnDropPath, watchDroppedProviderReturn } from "@space/desktop-shell/main-shell";
import { badgerLinks } from "../src/main/protocolLink";

const CODE = "abcdefghijklmnopqrstuvwxyz012345";
const LINK = `badger://auth/provider?signinCode=${CODE}`;

const blockMainThread = (ms: number) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // busy: no timer and no window message runs meanwhile
  }
};

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// @req ACCT-SIGNIN-05[badger-desktop] a return link reaches a running desktop app whose main thread was busy when it came
describe("Badger provider return link while busy", () => {
  it("delivers the code of a link that came while Badger was busy, once it is free again", async () => {
    dir = mkdtempSync(join(tmpdir(), "sf-badger-provider-drop-"));
    const path = providerReturnDropPath(dir);
    const codes: (string | null)[] = [];
    const watch = watchDroppedProviderReturn({
      path,
      intervalMs: 20,
      onLink: (dropped) => {
        const link = badgerLinks.classify(dropped);
        codes.push(link.kind === "provider-return" && "code" in link.outcome ? link.outcome.code : null);
      },
    });
    watch.arm(); // Badger opened the provider in the browser
    blockMainThread(150);
    dropProviderReturn(path, LINK); // the browser's second launch, whose single-instance message is lost
    blockMainThread(150);
    expect(codes).toEqual([]);
    await sleep(120);
    console.info(`[badger-provider-return-drop] codes after the busy spell: ${JSON.stringify(codes)}`);
    expect(codes).toEqual([CODE]);
    watch.stop();
  });

  it("the second launch drops the link before requestSingleInstanceLock", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../src/main/index.ts"), "utf8");
    const drop = source.indexOf("dropProviderReturn(providerReturnDrop, launchLink.link)");
    const lock = source.indexOf("app.requestSingleInstanceLock()");
    const arm = source.indexOf("providerReturnDropWatch.arm()");
    const open = source.indexOf("void shell.openExternal(url)");
    console.info(`[badger-provider-return-drop] drop at ${drop}, lock at ${lock}, arm at ${arm}, openExternal at ${open}`);
    expect(drop).toBeGreaterThan(-1);
    expect(drop).toBeLessThan(lock);
    expect(arm).toBeGreaterThan(-1);
    expect(arm).toBeLessThan(open);
  });
});
