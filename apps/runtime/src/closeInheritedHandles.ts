/**
 * Side-effect module, imported FIRST by `index.ts`: drop every handle the runtime inherited from its spawner beyond
 * its stdio (PLAT-DESK-15). On Windows, Electron main (Node's libuv before 1.53) passes the runtime every
 * inheritable handle it holds, Chromium's `--remote-debugging-port` sockets included; the runtime outlives an
 * app-kill and is adopted on relaunch, so holding them kept that port bound after Electron died. It runs before any
 * other module, so nothing the runtime spawns or binds can inherit them in turn. Linux / macOS: 0 (their launcher
 * prelude closed every fd >= 3 already).
 */
import { getDesktopPlatform } from "@space/desktop-platform";

// Skipped under vitest: a test importing the entry must not close its worker's handles.
const closed = process.env.VITEST ? 0 : getDesktopPlatform().processes.closeInheritedHandles();
if (closed > 0) console.info(`[runtime] closed ${closed} inherited handle(s) (PLAT-DESK-15)`);
