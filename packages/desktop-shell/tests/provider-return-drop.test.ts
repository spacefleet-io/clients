/**
 * ACCT-SIGNIN-05: a provider return link handed to a second launch while the running app's main thread is busy is lost
 * by Electron's single-instance message on Windows (Chromium gives up on a window hung for 5 s). The second launch drops
 * the link in userData; the running app picks it up once its main thread is free again.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  dropProviderReturn,
  providerReturnDropPath,
  takeDroppedProviderReturn,
  watchDroppedProviderReturn,
} from "../src/main-shell/providerReturnDrop";
import { PROVIDER_RETURN_TTL_MS } from "@space/shared/providerSignIn";

const LINK = "parrot://auth/provider?signinCode=abcdefghijklmnopqrstuvwxyz012345";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-provider-drop-"));
  path = providerReturnDropPath(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The running app's main thread doing something long and synchronous: no timer, no window message runs meanwhile. */
const blockMainThread = (ms: number) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // busy
  }
};

// @req ACCT-SIGNIN-05 a return link reaches a running desktop app whose main thread was busy when it came
describe("provider return drop", () => {
  it("delivers a link that came while the running app was busy, once it is free again", async () => {
    const received: string[] = [];
    const watch = watchDroppedProviderReturn({ path, onLink: (link) => received.push(link), intervalMs: 20 });
    watch.arm(); // the app opened the provider in the browser
    blockMainThread(150); // opening the browser on a cold machine keeps the main thread busy...
    dropProviderReturn(path, LINK); // ...when the browser's second launch drops the link and its message is lost
    blockMainThread(150);
    expect(received).toEqual([]);
    await sleep(120);
    console.info(`[provider-return-drop] received after the busy spell: ${received.length}`);
    expect(received).toEqual([LINK]);
    expect(existsSync(path)).toBe(false);
    await sleep(80);
    expect(received).toEqual([LINK]); // handed over once
    watch.stop();
  });

  it("takes a drop once and deletes it", () => {
    dropProviderReturn(path, LINK);
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ v: 1, link: LINK });
    expect(takeDroppedProviderReturn(path)).toBe(LINK);
    expect(takeDroppedProviderReturn(path)).toBeNull();
  });

  it("ignores a drop older than the mailbox TTL, and a malformed one", () => {
    let clock = 1_000;
    dropProviderReturn(path, LINK, () => clock);
    clock += PROVIDER_RETURN_TTL_MS + 1;
    expect(takeDroppedProviderReturn(path, () => clock)).toBeNull();
    expect(existsSync(path)).toBe(false);
    writeFileSync(path, "{not json");
    expect(takeDroppedProviderReturn(path)).toBeNull();
    expect(existsSync(path)).toBe(false);
  });

  it("stops looking once the TTL passes without a link", async () => {
    let clock = 0;
    const received: string[] = [];
    const watch = watchDroppedProviderReturn({ path, onLink: (link) => received.push(link), intervalMs: 10, now: () => clock });
    watch.arm();
    clock = PROVIDER_RETURN_TTL_MS + 1;
    await sleep(40);
    clock = PROVIDER_RETURN_TTL_MS + 2;
    dropProviderReturn(path, LINK, () => clock);
    await sleep(40);
    expect(received).toEqual([]);
    expect(existsSync(path)).toBe(true);
  });
});

