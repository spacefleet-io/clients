/**
 * ACCT-SIGNIN-05 on Windows and Linux: the browser hands the `<scheme>://auth/provider` link to a second launch of the
 * app, which passes it to the running one over Electron's single-instance message (`second-instance`). On Windows that
 * message is sent with `SMTO_ABORTIFHUNG`: when the running app's main thread has not answered window messages for 5 s
 * (busy opening the browser on a cold machine, a long synchronous step), Chromium treats it as hung, the second launch
 * reports "handed over" and quits, and the link is lost.
 *
 * So the second launch also drops the link in a file in the user-only data dir before it asks for the lock; the running
 * app takes it on `second-instance`, when the sign-in screen pulls, and by checking the file while a provider sign-in is
 * open. Taking deletes the file, so a link is handed over once. The code in it is single-use and bound to the PKCE
 * verifier only the window holds: a copy on disk for at most `PROVIDER_RETURN_TTL_MS` signs nobody in.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROVIDER_RETURN_TTL_MS } from "@space/shared/providerSignIn";

export const PROVIDER_RETURN_DROP_FILE = "provider-return.json";
/** How often the running app looks for a dropped link while a provider sign-in is open. */
export const PROVIDER_RETURN_DROP_POLL_MS = 1_000;

export const providerReturnDropPath = (userDataDir: string): string => join(userDataDir, PROVIDER_RETURN_DROP_FILE);

/** Writes the return link for the running app; atomic (write, then rename) so a reader never sees half a file. */
export const dropProviderReturn = (path: string, link: string, now: () => number = Date.now): void => {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify({ v: 1, at: now(), link }), { mode: 0o600 });
  renameSync(temp, path);
};

/** Takes the dropped link once (the file is deleted); `null` when none, unreadable, or older than the mailbox TTL. */
export const takeDroppedProviderReturn = (path: string, now: () => number = Date.now): string | null => {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  rmSync(path, { force: true });
  try {
    const raw = JSON.parse(text) as { v?: unknown; at?: unknown; link?: unknown };
    if (raw.v !== 1 || typeof raw.at !== "number" || typeof raw.link !== "string") return null;
    return now() - raw.at > PROVIDER_RETURN_TTL_MS ? null : raw.link;
  } catch {
    return null;
  }
};

export type ProviderReturnDropWatch = {
  /** A provider sign-in was opened: look for a dropped link until one comes or the mailbox TTL passes. */
  arm: () => void;
  stop: () => void;
};

/** Checks the drop file every `intervalMs` while armed and calls `onLink` with a link it takes. */
export const watchDroppedProviderReturn = (options: {
  path: string;
  onLink: (link: string) => void;
  intervalMs?: number;
  now?: () => number;
}): ProviderReturnDropWatch => {
  const now = options.now ?? Date.now;
  let timer: NodeJS.Timeout | undefined;
  let until = 0;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const check = () => {
    const link = takeDroppedProviderReturn(options.path, now);
    if (link !== null) {
      stop();
      options.onLink(link);
    } else if (now() > until) stop();
  };
  return {
    arm: () => {
      until = now() + PROVIDER_RETURN_TTL_MS;
      if (timer) return;
      timer = setInterval(check, options.intervalMs ?? PROVIDER_RETURN_DROP_POLL_MS);
      timer.unref();
    },
    stop,
  };
};
