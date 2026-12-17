// UX-CRASH-02 on the phone's pages: a page whose album, artist, playlist or genre is no longer in the library says so
// (the passing notice) and goes back where it was opened from, or Home when it is the first page. The pages draw these
// as an element (never call a hook for it), so a page's tests that call it as a plain function stay as they are; both
// are memo components, redrawn only when what they judge changes (and left alone by tests expanding a page's own parts).
//
// Judged only while the page is the one on screen: after the user's own Delete the page pops at once, and the library
// read that lands during that pop must not say "gone" and pop a second time.
import React, { memo, useRef } from "react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSubjectGone, type SubjectKind } from "@space/mobile-shell/screen-watchdog";
import type { ScreenNoticeKey } from "@space/mobile-shell/screen-notice-bus";
import { scopeLogger } from "@space/mobile-shell/logger";
import type { RootStack } from "./routes";

const log = scopeLogger("parrot-screen");

export type SubjectGoneBackProps = {
  /** The page's read answered and its item is not there (a failed read is not "gone": the page shows its error). */
  gone: boolean;
  kind: SubjectKind;
  textKey: ScreenNoticeKey;
};

export const SubjectGoneBack = memo(function SubjectGoneBack({ gone, kind, textKey }: SubjectGoneBackProps) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const focused = useIsFocused();
  useSubjectGone({
    gone: gone && focused,
    kind,
    textKey,
    leave: () => {
      const back = navigation.canGoBack();
      log.info("subject_gone.leave", { kind, to: back ? "previous" : "home" });
      if (back) navigation.goBack();
      else navigation.reset({ index: 0, routes: [{ name: "Main" }] });
    },
  });
  return null;
});

export type PlaylistGoneBackProps = {
  /** The playlist editor's list has it now. */
  listed: boolean;
  /** The library's answer to "is it stored?" (`playlistExists`); null before it answers, after a failed read, or for "Liked songs". */
  stored: boolean | null;
};

/**
 * A playlist page is gone once its playlist is not listed and either was listed before (deleted on this phone or
 * another device while open) or the library answers it is not stored (opened from a stale row, already deleted). A
 * playlist just made is stored before its page opens, so it never reads as gone while the list catches up. "Liked
 * songs" is never gone (the page draws no handler for it).
 */
export const PlaylistGoneBack = memo(function PlaylistGoneBack({ listed, stored }: PlaylistGoneBackProps) {
  const seen = useRef(false);
  if (listed && !seen.current) {
    seen.current = true;
    log.debug("playlist.listed", {});
  }
  return <SubjectGoneBack gone={!listed && (seen.current || stored === false)} kind="playlist" textKey="notify.screen.playlistGone" />;
});
