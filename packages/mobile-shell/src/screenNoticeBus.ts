/**
 * The way to the screen notice (UX-CRASH-02 "this title is no longer in your library", UX-CRASH-03 "this page couldn't
 * be shown") without its drawing: anything may ask (`showScreenNotice`, a plain function: the watchdog's leave and a
 * detail screen's "gone" step run outside any provider); `MobileScreenNoticeHost` (./screenNotice) listens and draws.
 * Kept apart from the toast so a screen's data hook does not load the notice's UI.
 */
import { scopeLogger } from "./logger";

const log = scopeLogger("screen");

/** The texts of `notify.screen` in `@space/notify-core/texts`. */
export type ScreenNoticeKey =
  | "notify.screen.titleGone"
  | "notify.screen.albumGone"
  | "notify.screen.artistGone"
  | "notify.screen.playlistGone"
  | "notify.screen.genreGone"
  | "notify.screen.screenEmpty"
  | "notify.screen.chapterStart"
  | "notify.screen.aboutPlace";

const hosts = new Set<(key: ScreenNoticeKey) => void>();

export const showScreenNotice = (key: ScreenNoticeKey): void => {
  if (hosts.size === 0) {
    // The move still happens; only the words are lost. Logged so a missing host is found, never silent.
    log.warn("screen.notice_no_host", { key });
    return;
  }
  log.info("screen.notice", { key, hosts: hosts.size });
  for (const host of hosts) host(key);
};

/** The host's subscription; returns its removal. */
export const listenScreenNotices = (host: (key: ScreenNoticeKey) => void): (() => void) => {
  hosts.add(host);
  return () => {
    hosts.delete(host);
  };
};
