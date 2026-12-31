/**
 * Zod schemas for the five `script-message` JSON envelopes shared between
 * the desktop renderer (mpvExternalMetadata.ts) and the in-mpv Lua scripts
 * (packages/mpv/resources/osc/sf.lua + sf-select.lua).
 *
 * Without a shared schema, dropping or renaming a field has no compile-time
 * signal — the renderer just stops sending it and the Lua side silently
 * does the wrong thing. The schemas below are the contract that lets the
 * desktop side parse outgoing payloads in dev (catching shape drift fast)
 * and the test suite assert that field accesses in sf.lua / sf-select.lua
 * still line up with what the renderer sends.
 *
 * Each schema is intentionally PERMISSIVE on extra fields (`.passthrough()`
 * where applicable) because the renderer historically attaches fields the
 * Lua side ignores (e.g. `format` on subtitles, `orderIndex` on chapters)
 * and removing them would change wire payloads on the same release where
 * the schemas land.
 */

import { z } from "zod";

/**
 * sf-subtitles-json — an array of external subtitle entries.
 *
 * Lua side (sf.lua: apply_subtitles_json + maybe_add_subtitle):
 *   reads `sub.url`, `sub.title`, `sub.lang`, `sub.selected`.
 *
 * CRITICAL — `selected: boolean` is the field plumbed by commit 7d42d8ff
 * to fix the refresh-seek loop. At most ONE entry per payload should be
 * `selected: true`; the renderer enforces this in
 * useMpvPlaybackEngine.ts:466+. Dropping or weakening this field
 * resurrects the 1–4s replay loop bug. Locked at
 * apps/badger/desktop/tests/mpv-external-metadata.test.ts:121+.
 */
export const subtitleEntrySchema = z.object({
  url: z.string(),
  title: z.string().nullable().optional(),
  lang: z.string().nullable().optional(),
  format: z.string().nullable().optional(),
  selected: z.boolean().optional(),
});

export const subtitlesPayloadSchema = z.array(subtitleEntrySchema);

export type SubtitleEntry = z.infer<typeof subtitleEntrySchema>;
export type SubtitlesPayload = z.infer<typeof subtitlesPayloadSchema>;

/**
 * sf-chapters-json — an array of chapter entries.
 *
 * Lua side (sf.lua: apply_chapters_json):
 *   reads `chapter.startSeconds`, `chapter.title`.
 *
 * Renderer also attaches `endSeconds` (nullable) and `orderIndex` for the
 * record — the Lua side ignores these but they remain on the wire and
 * therefore in the schema.
 */
export const chapterEntrySchema = z.object({
  title: z.string(),
  startSeconds: z.number(),
  endSeconds: z.number().nullable().optional(),
  orderIndex: z.number().int().optional(),
});

export const chaptersPayloadSchema = z.array(chapterEntrySchema);

export type ChapterEntry = z.infer<typeof chapterEntrySchema>;
export type ChaptersPayload = z.infer<typeof chaptersPayloadSchema>;

/**
 * sf-audio-json — an array of audio-track display overrides keyed by ordinal.
 *
 * Lua side (sf-select.lua: apply_audio_json + rebuild_audio_label_overrides):
 *   reads `payload.title` and `payload.label` to render the override label.
 *   `lang` is part of the renderer's wire shape (mpvExternalMetadata.ts:48)
 *   but the Lua side currently ignores it.
 */
export const audioEntrySchema = z.object({
  title: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  lang: z.string().nullable().optional(),
});

export const audioPayloadSchema = z.array(audioEntrySchema);

export type AudioEntry = z.infer<typeof audioEntrySchema>;
export type AudioPayload = z.infer<typeof audioPayloadSchema>;

/**
 * sf-video-json — the quality each rung is stored under, for the quality menu (PLAY-TRACK-15).
 *
 * Lua side (sf-select.lua: apply_video_json):
 *   matches a video track by its `hls-bitrate` against `bitrate` (the rung's BANDWIDTH in the HLS master); rungs that
 *   share one are told apart by their order here, the master's. A track that matches none keeps the label made from
 *   its picture size.
 */
export const videoEntrySchema = z.object({
  bitrate: z.number(),
  label: z.string(),
});

export const videoPayloadSchema = z.array(videoEntrySchema);

export type VideoPayload = z.infer<typeof videoPayloadSchema>;

/**
 * sf-labels-json — UI-language strings the OSC menus show.
 *
 * Lua side (sf-select.lua: apply_labels_json):
 *   reads `payload.subtitlesOff`, the label of the subtitle menu's "Off" row
 *   (i18n `player.subtitlesOff`); the menu falls back to "Off" until it arrives.
 *   reads `payload.getMoreSubtitles`, the subtitle menu's last row (PLAY-SUBGET-02);
 *   absent or "" hides the row.
 *   reads `payload.addSubtitleFile`, the menu's last row "Add a subtitle file…" (PLAY-SUBGET-23);
 *   absent or "" hides the row.
 *   reads the track menus' prompts and empty-state lines (`selectSubtitle`,
 *   `selectSecondarySubtitle`, `selectAudioTrack`, `selectVideoTrack`,
 *   `noSubtitles`, `noAudioTracks`, `noVideoTracks`; i18n `player.menu*`);
 *   absent or "" keeps the previous text, English until the first payload.
 * Lua side (sf.lua): reads the audio notice's text (MPV-AUDIO-01/02: `audioRetry`, `audioRetrying`,
 *   `audioStallExplanation`, `audioNoOutputExplanation`, `audioOutputLabel`; i18n `player.audio*`), same rule; and
 *   `skip`, the skip texts (PLAY-SKIP-07: pill, "Was it right?" line, bar menu, Change times panel; i18n
 *   `player.skipUi.*`), each key read the same way.
 */
export const labelsPayloadSchema = z.object({
  subtitlesOff: z.string(),
  getMoreSubtitles: z.string().optional(),
  addSubtitleFile: z.string().optional(),
  selectSubtitle: z.string().optional(),
  selectSecondarySubtitle: z.string().optional(),
  selectAudioTrack: z.string().optional(),
  selectVideoTrack: z.string().optional(),
  noSubtitles: z.string().optional(),
  noAudioTracks: z.string().optional(),
  noVideoTracks: z.string().optional(),
  audioRetry: z.string().optional(),
  audioRetrying: z.string().optional(),
  audioStallExplanation: z.string().optional(),
  audioNoOutputExplanation: z.string().optional(),
  audioOutputLabel: z.string().optional(),
  skip: z.record(z.string(), z.string()).optional(),
});

export type LabelsPayload = z.infer<typeof labelsPayloadSchema>;

/**
 * sf-playback-json — the playback metadata bundle (skip markers, next-
 * episode CTA state, autoplay flag).
 *
 * Lua side (sf.lua: apply_playback_json):
 *   reads `parsed.markers[].type/startSeconds/endSeconds/autoSkip/ask`,
 *   `parsed.nextEpisode.id/label`,
 *   `parsed.autoplayNextEpisode`,
 *   `parsed.fallbackCountdownSeconds`,
 *   `parsed.skipMenu` (PLAY-SKIP-10: the control bar's skip button).
 * Only an intro's `autoSkip` can be true (PLAY-SKIP-02, PLAY-SKIP-12); sf.lua forces the others false too.
 */
export const skipMarkerSchema = z.object({
  type: z.enum(["intro", "recap", "credits", "preview"]),
  startSeconds: z.number(),
  endSeconds: z.number(),
  autoSkip: z.boolean().optional(),
  /** PLAY-SKIP-03: after the skip, ask "Was it right?" (times this device detected and is unsure of). */
  ask: z.boolean().optional(),
});

export const nextEpisodeSchema = z.object({
  id: z.string(),
  label: z.string(),
});

export const playbackPayloadSchema = z.object({
  markers: z.array(skipMarkerSchema),
  /** "What's playing" line; sf.lua applies it as `force-media-title` (PLAY-OVL-01). */
  title: z.string(),
  /** Target of the overlay's centre previous-episode button (PLAY-OVL-03). */
  previousEpisode: nextEpisodeSchema.nullable(),
  nextEpisode: nextEpisodeSchema.nullable(),
  autoplayNextEpisode: z.boolean(),
  fallbackCountdownSeconds: z.number(),
  skipMenu: z.boolean().optional(),
});

/**
 * Renderer → sf.lua `sf-skip-edit-json` (PLAY-SKIP-05): the answer to sf.lua's `sf-skip-edit preselect`, which
 * "Use these times for" choice the scope step starts on (`episode` when the new times are far from the rest of the
 * season), or the notice to show once a save or a "Yes" is stored (`saved`: "Saved for this season" / "… episode").
 */
export const skipEditAnswerSchema = z.union([
  z.object({ kind: z.literal("preselect"), scope: z.enum(["season", "episode"]) }),
  z.object({ kind: z.literal("saved"), scope: z.enum(["season", "episode"]) }),
  z.object({ kind: z.literal("failed") }),
]);
export type SkipEditAnswer = z.infer<typeof skipEditAnswerSchema>;

const skipEditSeconds = z.string().transform((value, ctx) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    ctx.addIssue({ code: "custom", message: `not a time: ${value}` });
    return z.NEVER;
  }
  return parsed;
});
const skipEditKind = z.enum(["intro", "credits"]);

/**
 * sf.lua → renderer `sf-skip-edit` arguments (PLAY-SKIP-03/05), all strings, times in seconds:
 * `verdict <kind> <start> <end> <duration>` ("Yes" on the asked line), `preselect <kind> <start> <end>` (which scope
 * to start the save step on), `save <kind> <start> <end> <season|episode> <duration>`.
 */
export const skipEditArgsSchema = z.union([
  z.tuple([z.literal("verdict"), skipEditKind, skipEditSeconds, skipEditSeconds, skipEditSeconds]),
  z.tuple([z.literal("preselect"), skipEditKind, skipEditSeconds, skipEditSeconds]),
  z.tuple([
    z.literal("save"),
    skipEditKind,
    skipEditSeconds,
    skipEditSeconds,
    z.enum(["season", "episode"]),
    skipEditSeconds,
  ]),
]);
export type SkipEditArgs = z.infer<typeof skipEditArgsSchema>;

export type SkipMarker = z.infer<typeof skipMarkerSchema>;
export type NextEpisode = z.infer<typeof nextEpisodeSchema>;
export type PlaybackPayload = z.infer<typeof playbackPayloadSchema>;

/**
 * Seek-bar preview pictures (MPV-PREV-01), main process → tog4in1.lua. `sf-preview-sheets`: the playing video has
 * previews of this size, one every `intervalSeconds`; or `{hint}`: it has none yet but they are still to come, and the
 * OSC writes `hint` (UI language, "Previews are being prepared") above the hover time instead of a picture
 * (MPV-PREV-06); or null: none (also once generation gave up), nothing is drawn above the hover time.
 * `sf-preview-picture`: the answer to the OSC's `sf-preview-hover <token> <seconds>`, a raw BGRA file of
 * `width` x `height` pixels, or `path: null` when that moment has no picture to show (the sheet failed to fetch or
 * decode): the OSC then removes the previous picture rather than keep a wrong moment on screen. The OSC drops it
 * unless `token` is its latest request.
 */
export const previewSheetsPayloadSchema = z
  .union([
    z.object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      intervalSeconds: z.number().positive(),
    }),
    z.object({ hint: z.string().min(1) }),
  ])
  .nullable();

export const previewPicturePayloadSchema = z.union([
  z.object({
    token: z.number().int(),
    path: z.string().min(1),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  z.object({ token: z.number().int(), path: z.null() }),
]);

export type PreviewSheetsPayload = z.infer<typeof previewSheetsPayloadSchema>;
export type PreviewPicturePayload = z.infer<typeof previewPicturePayloadSchema>;

/**
 * Audio notice, main process → sf.lua `sf-audio-stall`. `stalled`: the player plays without sound, and the OSC shows
 * the notice with its "Retry with sound" action, naming the output and device mpv reported. `reason` says why:
 * `frozen` (absent too, MPV-AUDIO-01) the audio output stopped taking sound and the player dropped to no sound so the
 * picture keeps moving; `no-output` (MPV-AUDIO-02) no sound output could be opened and mpv plays on its null output.
 * `cleared`: sound is being retried (or the user picked an audio track), the OSC removes the notice. The OSC answers
 * the action with `sf-audio-retry` (LUA_OUTBOUND_CHANNELS).
 */
export const audioStallPayloadSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("stalled"),
    reason: z.enum(["frozen", "no-output"]).optional(),
    output: z.string(),
    device: z.string(),
  }),
  z.object({ state: z.literal("cleared") }),
]);

export type AudioStallPayload = z.infer<typeof audioStallPayloadSchema>;

/**
 * sf-subtitle-fetch-json — what the "Get more subtitles…" / "Add a subtitle file…" flows show in mpv
 * (PLAY-SUBGET-02, -23, -24).
 *
 * Lua side (sf-select.lua: apply_subtitle_fetch_json):
 *   `panel` draws a centred message box (`dismissable`: Escape sends `cancel`);
 *   `list` opens mpv's select menu (a pick sends `pick <key>`, closing sends `cancel`); a fetched subtitle's row
 *   reads "♻ French · Try another version" (PLAY-SUBGET-18);
 *   `confirm` draws the "Replace your French subtitle?" panel (PLAY-SUBGET-18): `title`, `body`, and the two
 *   choices `confirm` ("Replace it": Enter or a click sends `replace`) and `keep` ("Keep the current one": Escape
 *   or a click sends `keep`, back to the list);
 *   `title` opens mpv's text field (`input.get`) prefilled with `query`, for a media without a catalog id
 *   (PLAY-SUBGET-24): Enter sends `title <text>`, closing sends `cancel`;
 *   `close` removes whatever is shown.
 */
export const subtitleFetchViewSchema = z.union([
  z.object({ panel: z.string(), dismissable: z.boolean() }),
  z.object({
    list: z.object({ prompt: z.string(), items: z.array(z.object({ key: z.string(), label: z.string() })) }),
  }),
  z.object({ title: z.object({ prompt: z.string(), field: z.string(), query: z.string() }) }),
  z.object({ confirm: z.object({ title: z.string(), body: z.string(), confirm: z.string(), keep: z.string() }) }),
  z.object({ close: z.literal(true) }),
]);

export type SubtitleFetchView = z.infer<typeof subtitleFetchViewSchema>;

/**
 * sf-subtitle-pieces-json — PLAY-TRACK-07/10: a subtitle cut into 5-minute pieces is in mpv as one track per piece
 * it holds; this tells the subtitle menu which files are pieces of one subtitle, so it lists that subtitle once.
 *
 * Lua side (sf-select.lua: apply_subtitle_pieces_json): `files` maps a piece's path (the track's `external-filename`)
 * to its subtitle's sort key, the id of that subtitle's first track in the file; pieces with the same key are one row.
 * Sent before the `sub-add` of a piece: a track id exists only after it. A malformed payload, or a new file, clears it.
 */
export const subtitlePiecesMenuSchema = z.object({
  files: z.record(z.string(), z.number().int()),
});

export type SubtitlePiecesMenu = z.infer<typeof subtitlePiecesMenuSchema>;

/**
 * OSC action file — written by sf.lua, read by the Electron main process
 * via a 150ms file-watch poll. This is the lone non-`script-message`
 * envelope: Lua writes the JSON to a temp file path (passed in via
 * --script-opts=sf-actions_file=...) and the main process polls the file
 * for changes.
 *
 * Lua side (sf.lua: write_episode_action):
 *   writes `{"type":"next_episode"|"previous_episode","requestedAt":<unix_ms>,"timePos":<s>}`
 *   (next/previous: the overlay's centre episode buttons, the Next-episode
 *   pill and auto-play next). `timePos` is mpv's time-pos when the action
 *   was written (absent when mpv has none): the place in the episode left,
 *   which the renderer saves before it switches (PLAY-RESUME-02).
 *
 * Main side (apps/badger/desktop/src/main/externalMpv.ts: startOscActionPolling):
 *   reads the file, JSON.parses, validates against this schema,
 *   forwards to the renderer via the multiplexed `sf-mpv-external-message`
 *   IPC channel as `{ type: "osc_action", action }` (Tier-4 retired the
 *   former per-event `sf-mpv-external-osc-action` channel).
 *
 * The schema is intentionally a closed shape, and a Tier-6 candidate is to
 * migrate this to `script-message` outright. Until then, the schema catches
 * malformed writes (truncated during the next file-write race, future
 * Lua-side field changes).
 */
export const oscActionFileSchema = z.object({
  type: z.union([z.literal("next_episode"), z.literal("previous_episode")]),
  requestedAt: z.number(),
  timePos: z.number().optional(),
});

export type OscActionFile = z.infer<typeof oscActionFileSchema>;

/**
 * Registry of script-message channel names → payload schemas.
 *
 * `buildScriptMessageCommand` (in commands.ts) keys off this map to
 * validate outgoing payloads in dev mode.
 */
export const ENVELOPE_SCHEMAS = {
  "sf-subtitles-json": subtitlesPayloadSchema,
  "sf-chapters-json": chaptersPayloadSchema,
  "sf-audio-json": audioPayloadSchema,
  "sf-video-json": videoPayloadSchema,
  "sf-labels-json": labelsPayloadSchema,
  "sf-playback-json": playbackPayloadSchema,
  "sf-preview-sheets": previewSheetsPayloadSchema,
  "sf-preview-picture": previewPicturePayloadSchema,
  "sf-audio-stall": audioStallPayloadSchema,
  "sf-subtitle-fetch-json": subtitleFetchViewSchema,
  "sf-skip-edit-json": skipEditAnswerSchema,
  "sf-subtitle-pieces-json": subtitlePiecesMenuSchema,
} as const;

export type EnvelopeChannel = keyof typeof ENVELOPE_SCHEMAS;

export type EnvelopePayload<C extends EnvelopeChannel> = z.infer<typeof ENVELOPE_SCHEMAS[C]>;
