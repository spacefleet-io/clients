import { useEffect, useMemo, useRef, useState } from "react";
import i18n from "i18next";
import type { MediaDetails, SubtitleTrack } from "@space/shared/libraryTypes";
import {
  isFetchedSubtitleSource,
  replaceFetchedSubtitle,
  storeFetchedSubtitle,
  subtitleFetchCopy,
  subtitleFetchNeedsTitle,
  subtitleFetchTarget,
  subtitleFetchVideo,
  subtitleTitleMatches,
  type StoredSubtitleFile,
  type SubtitleFetchEntry,
  type SubtitleFetchTarget,
} from "@space/shared/subtitleFetch";
import { tryAnotherSubtitleVersion } from "@space/shared/subtitleFetchFlow";
import { isKnownFrameRate, subtitleTimingKey } from "@space/shared/subtitleRetime";
import { checkStoredSubtitleTiming, subtitleSearchFps } from "@space/shared/subtitleTiming";
import type { TrackPrefsPatch } from "@space/shared/trackPrefs";
import { buildScriptMessageCommand, LUA_CHANNELS, type MpvCommand, type SubtitleFetchView } from "@space/mpv-protocol";
import { deleteStorageObjects } from "@/api";
import { metadataClient } from "@/lib/metadataTickets";
import type { AddSubtitleTrack } from "@/lib/playbackTypes";
import { createMpvSubtitleFetch, parseSubtitleFetchMessage, type MpvSubtitleFetch } from "@/lib/mpvSubtitleFetch";
import { storeDesktopSubtitleFile, subtitleFetchStoreDeps } from "@/lib/subtitleFetchStore";
import { useOnline } from "@space/desktop-shell/hooks";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "mpv-subtitle-fetch" });

/**
 * "Get more subtitles…" in the mpv subtitle menu (PLAY-SUBGET-02): pauses on the row, runs the shared flow through
 * sf-select.lua's panels and list, stores like the "Get subtitles" dialog, then resumes; `onAdded` switches the new
 * subtitle on. Returns the row's label for the metadata payload ("" hides the row). The subtitles button always opens
 * the menu first; only this row searches (PLAY-SUBGET-24). Offline the row stays, marked "Needs an internet connection",
 * and picking it only shows that line over the video (PLAY-SUBGET-12). A media with no catalog id gets the row too when
 * a title search can stand in: the flow then starts with mpv's title field (PLAY-SUBGET-24).
 *
 * While a fetched subtitle is on, the menu also offers "Try another version" (PLAY-SUBGET-07): the next-best file of
 * that subtitle's entry replaces it (same name and language, one track), shown through the same panels. The old
 * subtitle's stored file is then deleted unless the library still names it.
 *
 * "Add a subtitle file…" (PLAY-SUBGET-23), the menu's last row whenever the host can store: pauses, opens the OS file
 * picker (.srt/.ass/.ssa/.vtt), stores the file encrypted like a fetched subtitle (source "added-file"), then
 * `onFileAdded` switches it on and playback resumes. Offline it is marked and only says so, like "Get more".
 *
 * A fetched subtitle that is on is checked against the video's speed (PLAY-SUBGET-26): one made for another speed is
 * retimed, stored in place of the old one like "Try another version", and `onReplaced` switches mpv to it.
 */
export const useMpvSubtitleFetch = (params: {
  open: boolean;
  /** mpv runs as the external player (the row's messages come from its sf-select.lua). */
  isExternalPlayer: () => boolean;
  media: MediaDetails;
  episodeId: string | null;
  token: string | null;
  /** Absent: the host cannot store a subtitle, so the row is not offered. */
  addSubtitleTrack?: AddSubtitleTrack;
  /** Absent: the host cannot delete a track, so "Try another version" is not offered. Resolves once the library has. */
  removeSubtitleTrack?: (trackId: string) => Promise<void>;
  /** The stored files the library names for a media; absent, a replaced subtitle's file is kept. */
  getMediaObjectKeys?: (mediaId: string) => Promise<string[]>;
  /** The library subtitle that is on; null when Off or not a library track. */
  selectedSubtitle: SubtitleTrack | null;
  setTrackPrefs: (mediaId: string, patch: TrackPrefsPatch) => Promise<void>;
  /** The library's synced settings: the frame rate a stored subtitle's timing follows (PLAY-SUBGET-26). */
  getSharedSetting: (key: string) => { value: string } | null;
  setSharedSetting: (key: string, value: string) => Promise<void>;
  /** A stored subtitle's text, decrypted (the playback proxy mpv loads it from). */
  readSubtitleText?: (objectKey: string) => Promise<string>;
  /** Playing the pieces saved on this device: stored subtitles are not checked (PLAY-SUBGET-26). */
  isOfflinePlayback?: () => boolean;
  /**
   * mpv's frame rate for the open file (`container-fps`), null when unknown. Ranks subtitles by frame rate for a
   * library file recorded before frame rates were (PLAY-SUBGET-14); the stored rate wins when there is one.
   */
  readFrameRate?: () => Promise<number | null>;
  sendExternalCommand: (command: MpvCommand) => Promise<boolean>;
  sendPauseCommand: (paused: boolean) => Promise<unknown>;
  /** The menu's "Off" label, re-sent with the row's label when going on- or offline mid-playback. */
  subtitlesOffLabel: string;
  onAdded: (entry: SubtitleFetchEntry, episodeId: string | null) => void;
  /** "Add a subtitle file…" stored `stored`: the player switches it on; playback resumes right after. */
  onFileAdded: (stored: StoredSubtitleFile, episodeId: string | null) => void;
  /**
   * Another version replaced `track` (deleted from the library by now): the player drops it from mpv and switches
   * the new one (same language and name) on; playback resumes once this settles.
   */
  onReplaced: (track: SubtitleTrack, episodeId: string | null) => Promise<void>;
}): { getMoreSubtitlesLabel: string; tryAnotherVersionLabel: string; addSubtitleFileLabel: string } => {
  const online = useOnline();
  const uiLanguage = i18n.language || "en";
  const target = useMemo(() => subtitleFetchTarget(params.media, params.episodeId), [params.media, params.episodeId]);
  const needsTitle = useMemo(
    () => (target ? null : subtitleFetchNeedsTitle(params.media, params.episodeId)),
    [target, params.media, params.episodeId]
  );
  const latest = useRef({ ...params, online, uiLanguage, target, needsTitle });
  latest.current = { ...params, online, uiLanguage, target, needsTitle };
  const liveFrameRate = useRef<number | null>(null);
  // Re-runs the stored subtitle's speed check once mpv reports the rate (PLAY-SUBGET-26).
  const [liveRate, setLiveRate] = useState<number | null>(null);

  // mpv knows the rate only once the file is open: retry a few times, well before anyone reaches the menu.
  useEffect(() => {
    liveFrameRate.current = null;
    setLiveRate(null);
    if (!params.open || (target && target.libraryFrameRate !== null)) return;
    const read = latest.current.readFrameRate;
    if (!read) return;
    let live = true;
    let timer: number | undefined;
    const attempt = async (left: number) => {
      const rate = await read().catch(() => null);
      if (!live) return;
      if (rate === null && left > 0) {
        timer = window.setTimeout(() => void attempt(left - 1), 2000);
        return;
      }
      liveFrameRate.current = rate;
      setLiveRate(rate);
      log.info({ mediaId: params.media.id, episodeId: params.episodeId, rate }, "get more subtitles: frame rate read from mpv");
    };
    void attempt(15);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [params.open, target, params.media.id, params.episodeId]);
  // The stored frame rate, else mpv's for a file recorded before frame rates were (PLAY-SUBGET-14).
  const withFrameRate = (shape: SubtitleFetchTarget | null): SubtitleFetchTarget | null =>
    shape && shape.libraryFrameRate === null && liveFrameRate.current !== null
      ? { ...shape, libraryFrameRate: liveFrameRate.current }
      : shape;

  const replaceDeps = (now: typeof latest.current, trackId: string, what: string) => ({
    objectInUse: async (key: string) => !now.getMediaObjectKeys || (await now.getMediaObjectKeys(now.media.id)).includes(key),
    deleteObject: async (key: string) => {
      if (!now.token) throw new Error("NO_TOKEN");
      await deleteStorageObjects(now.token, [key]);
      log.info({ mediaId: now.media.id, episodeId: now.episodeId, trackId, key }, `${what}: old file deleted`);
    },
    onDeleteFailed: (key: string, error: unknown) =>
      log.warn({ mediaId: now.media.id, episodeId: now.episodeId, key, error: String(error) }, `${what}: old file kept`),
  });

  // A fetched subtitle made for another speed than this video is retimed and swapped in (PLAY-SUBGET-26): a
  // subtitle fetched before the app retimed, or for a copy of another speed. Not offline, nor on saved pieces.
  const selectedId = params.selectedSubtitle?.id;
  const selectedKey = params.selectedSubtitle?.objectKey;
  useEffect(() => {
    const now = latest.current;
    const track = now.selectedSubtitle;
    const { media, episodeId, addSubtitleTrack, removeSubtitleTrack, readSubtitleText } = now;
    if (!params.open || !track?.objectKey || !isFetchedSubtitleSource(track.source)) return;
    if (!now.online || now.isOfflinePlayback?.() || !addSubtitleTrack || !removeSubtitleTrack || !readSubtitleText) return;
    const video = subtitleFetchVideo(withFrameRate(subtitleFetchTarget(media, episodeId, 0)));
    if (!isKnownFrameRate(video?.frameRate)) return;
    const objectKey = track.objectKey;
    const storeDeps = subtitleFetchStoreDeps({
      media,
      episodeId,
      token: now.token,
      addSubtitleTrack,
      setTrackPrefs: now.setTrackPrefs,
      video,
      setSharedSetting: now.setSharedSetting,
    });
    const target = now.target;
    void checkStoredSubtitleTiming({ ...track, objectKey, format: track.format ?? null }, () => readSubtitleText(objectKey), video, {
      ...storeDeps,
      ...replaceDeps(now, track.id, "subtitle retimed"),
      readTiming: (key) => now.getSharedSetting(subtitleTimingKey(key))?.value ?? null,
      searchFps: (fileId) =>
        subtitleSearchFps(
          () => (target ? metadataClient.subtitles(target.request) : Promise.resolve({ reachable: false, subtitles: [] })),
          fileId
        ),
      removeTrack: removeSubtitleTrack,
    })
      .then((result) => result.saved)
      .then(async (saved) => {
        if (!saved || !latest.current.open || latest.current.selectedSubtitle?.id !== track.id) return;
        log.info({ mediaId: media.id, episodeId, trackId: track.id }, "subtitle retimed: switching to the retimed copy");
        await latest.current.onReplaced(track, episodeId);
      })
      .catch((error: unknown) => log.warn({ err: error, trackId: track.id }, "subtitle retimed: player swap failed"));
  }, [params.open, selectedId, selectedKey, liveRate]);

  useEffect(() => {
    if (!params.open) return;
    let flow: MpvSubtitleFetch | null = null;
    // Offline, "Get subtitles" / "Try another version" only says why it cannot (#2500); Escape closes that line.
    let offlineNotice = false;
    const send = (view: SubtitleFetchView) =>
      void latest.current.sendExternalCommand(buildScriptMessageCommand(LUA_CHANNELS.SUBTITLE_FETCH_JSON, view));
    const unsubscribe = window.sf?.onMpvExternalMessage?.((msg) => {
      const message = parseSubtitleFetchMessage(msg);
      if (!message || !latest.current.isExternalPlayer()) return;
      if (message.action === "cancel" && offlineNotice) {
        offlineNotice = false;
        send({ close: true });
        return;
      }
      if (message.action === "open" || message.action === "version" || message.action === "add-file") {
        const now = latest.current;
        const { media, episodeId, token, addSubtitleTrack, removeSubtitleTrack, getMediaObjectKeys, setTrackPrefs, selectedSubtitle } = now;
        if (!addSubtitleTrack) return;
        if (!now.online) {
          log.info({ mediaId: media.id, episodeId, action: message.action }, "get more subtitles: offline, saying so");
          flow?.dispose();
          flow = null;
          offlineNotice = true;
          send({ panel: subtitleFetchCopy(now.uiLanguage).offline, dismissable: true });
          return;
        }
        offlineNotice = false;
        const replacing =
          message.action === "version" && removeSubtitleTrack && selectedSubtitle && isFetchedSubtitleSource(selectedSubtitle.source)
            ? selectedSubtitle
            : null;
        if (message.action === "version" && !replacing) {
          log.warn({ mediaId: media.id, episodeId, selected: selectedSubtitle?.id ?? null }, "try another version: no fetched subtitle on");
          return;
        }
        flow?.dispose();
        log.info(
          {
            mediaId: media.id,
            episodeId,
            action: message.action,
            searchable: now.target !== null,
            byTitle: now.needsTitle !== null,
            trackId: replacing?.id,
          },
          "get more subtitles: opened, pausing"
        );
        void now.sendPauseCommand(true);
        const resume = () => void latest.current.sendPauseCommand(false);
        const target = withFrameRate(now.target);
        // The rate and length a file made for another speed is retimed to (PLAY-SUBGET-26); a title-searched media's
        // file doesn't depend on the catalog id, so a stand-in one reads it.
        const video = subtitleFetchVideo(target ?? withFrameRate(subtitleFetchTarget(media, episodeId, 0)));
        const storeDeps = subtitleFetchStoreDeps({
          media,
          episodeId,
          token,
          addSubtitleTrack,
          setTrackPrefs,
          video,
          setSharedSetting: now.setSharedSetting,
        });
        const needsTitle = now.needsTitle;
        flow = createMpvSubtitleFetch({
          uiLanguage: now.uiLanguage,
          target,
          search: (request) => metadataClient.subtitles(request),
          store: (entry, report, signal) => storeFetchedSubtitle(entry, report, storeDeps, signal),
          // No catalog id: the title the app shows, looked up through the metadata service's title search; only the
          // picked match's catalog id is then searched (PLAY-SUBGET-14, -24).
          findTitle: needsTitle
            ? {
                query: needsTitle.query,
                find: async (query) => {
                  const matches = subtitleTitleMatches((await metadataClient.search(needsTitle.type, query)).results);
                  log.info({ mediaId: media.id, episodeId, type: needsTitle.type, matches: matches.length }, "get more subtitles: title looked up");
                  return matches;
                },
              }
            : undefined,
          targetFor: (match) => withFrameRate(subtitleFetchTarget(media, episodeId, match.catalogId)),
          addFile: {
            pick: async () => (await window.sf?.pickSubtitleFile?.()) ?? null,
            store: (file) =>
              storeDesktopSubtitleFile(file, {
                media,
                episodeId,
                token,
                addSubtitleTrack,
                setTrackPrefs,
                setSharedSetting: now.setSharedSetting,
                uiLanguage: now.uiLanguage,
              }),
          },
          onFileAdded: (stored) => {
            log.info({ mediaId: media.id, episodeId, language: stored.language, label: stored.label }, "add a subtitle file: added, resuming");
            latest.current.onFileAdded(stored, episodeId);
            resume();
          },
          tryAnother:
            replacing && removeSubtitleTrack
              ? {
                  name: replacing.label,
                  run: (report, signal) =>
                    tryAnotherSubtitleVersion(
                      {
                        uiLanguage: now.uiLanguage,
                        libraryFileName: target?.libraryFileName,
                        libraryFrameRate: target?.libraryFrameRate,
                        track: replacing,
                        search: () =>
                          target ? metadataClient.subtitles(target.request) : Promise.resolve({ reachable: false, subtitles: [] }),
                        replace: (file, stage, replaceSignal) =>
                          replaceFetchedSubtitle(
                            replacing,
                            file,
                            stage,
                            {
                              ...storeDeps,
                              ...replaceDeps(now, replacing.id, "try another version"),
                              removeTrack: removeSubtitleTrack,
                            },
                            replaceSignal
                          ),
                      },
                      (step) => {
                        log.info({ mediaId: media.id, episodeId, trackId: replacing.id, step }, "try another version: step");
                        report(step);
                      },
                      signal
                    ),
                }
              : undefined,
          onReplaced: () => {
            log.info({ mediaId: media.id, episodeId, trackId: replacing?.id }, "try another version: replaced, resuming");
            if (!replacing) return resume();
            void latest.current
              .onReplaced(replacing, episodeId)
              .catch((error: unknown) => log.warn({ err: error, trackId: replacing.id }, "try another version: player swap failed"))
              .finally(resume);
          },
          show: send,
          onAdded: (entry) => {
            log.info({ mediaId: media.id, episodeId, language: entry.language, trackName: entry.trackName }, "get more subtitles: added, resuming");
            latest.current.onAdded(entry, episodeId);
            resume();
          },
          onCancelled: () => {
            log.info({ mediaId: media.id, episodeId }, "get more subtitles: left, resuming");
            resume();
          },
        });
      }
      flow?.handle(message);
    });
    return () => {
      flow?.dispose();
      unsubscribe?.();
    };
  }, [params.open]);

  const copy = subtitleFetchCopy(uiLanguage);
  const withOffline = (label: string) => (online ? label : `${label} · ${copy.offline}`);
  const getMoreSubtitlesLabel = params.addSubtitleTrack && (target || needsTitle) ? withOffline(copy.getMore) : "";
  const tryAnotherVersionLabel =
    getMoreSubtitlesLabel && params.removeSubtitleTrack && isFetchedSubtitleSource(params.selectedSubtitle?.source)
      ? withOffline(copy.tryAnother)
      : "";
  // PLAY-SUBGET-23: whenever the host can store a subtitle, catalog id or not.
  const addSubtitleFileLabel = params.addSubtitleTrack ? withOffline(copy.addFile) : "";

  // The launch payload carries the labels; a change while playing (going on- or offline, another subtitle switched
  // on) is re-sent on its own.
  const labelsKey = `${getMoreSubtitlesLabel}\n${tryAnotherVersionLabel}\n${addSubtitleFileLabel}`;
  const sentLabels = useRef(labelsKey);
  useEffect(() => {
    if (!params.open || sentLabels.current === labelsKey) return;
    sentLabels.current = labelsKey;
    if (!latest.current.isExternalPlayer()) return;
    const labels = {
      subtitlesOff: latest.current.subtitlesOffLabel,
      getMoreSubtitles: getMoreSubtitlesLabel,
      tryAnotherVersion: tryAnotherVersionLabel,
      addSubtitleFile: addSubtitleFileLabel,
    };
    log.info(labels, "menu labels re-sent");
    void latest.current.sendExternalCommand(buildScriptMessageCommand(LUA_CHANNELS.LABELS_JSON, labels));
  }, [params.open, labelsKey]);

  return { getMoreSubtitlesLabel, tryAnotherVersionLabel, addSubtitleFileLabel };
};
