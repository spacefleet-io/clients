import { loadWin32Api, OBJ_INHERIT, type Win32Api } from "./win32api";

/**
 * Close every inheritable handle this process holds that its parent did not pass on purpose (the std handles and
 * the CRT fd table of its STARTUPINFO); returns how many were closed.
 *
 * Why the child does it: libuv before 1.53 (so Node in Electron 45) spawns with `bInheritHandles=TRUE` and no
 * PROC_THREAD_ATTRIBUTE_HANDLE_LIST, so a child gets every inheritable handle of Electron main. Chromium creates its
 * sockets without WSA_FLAG_NO_HANDLE_INHERIT, so that includes the `--remote-debugging-port` listener and the
 * DevTools connections. The runtime outlives an app-kill and is adopted on relaunch; holding those sockets it kept
 * the port bound after Electron died. Electron main has no FFI to clear the flag, so the runtime drops them itself,
 * first thing at startup, before it spawns anything that would inherit them in turn.
 */
export const closeInheritedHandles = (api: Win32Api | null = loadWin32Api()): number => {
  if (!api) return 0;
  const snapshot = api.listOwnHandles();
  if (!snapshot) return 0;
  const passed = new Set(api.passedHandles());
  let closed = 0;
  for (const entry of snapshot) {
    if ((entry.attributes & OBJ_INHERIT) === 0 || passed.has(entry.value)) continue;
    if (api.closeHandle(entry.value)) closed++;
  }
  return closed;
};
