/**
 * "Get subtitles" (PLAY-SUBGET): turns the metadata service's full subtitle list for one film or episode into the
 * entries the user picks from. Pure and shared by the Badger desktop app and the web player, so both show the same
 * list, pick the same file and name the added track the same way.
 *
 * - One entry per language, kind and cut (PLAY-SUBGET-06, -15, -16); the raw files are never shown.
 * - Inside an entry the files are ranked against the user's own file name (PLAY-SUBGET-14): version tag, then
 *   disc or download format, then frame rate, then resolution, then download count. The frame-rate step needs both
 *   rates; a file the library has no rate for, or a subtitle the metadata service lists none for, skips it.
 * - The entry name is the language in the UI language plus "(Hearing impaired)" / "(Foreign parts only)", and a
 *   cut ("French — Director's cut"); the stored track gets that name, numbered when taken (PLAY-SUBGET-17, -18).
 * - An entry whose language and kind the copy already has is marked (PLAY-SUBGET-18).
 */
import { ADDED_SUBTITLE_FILE_SOURCE, fetchedSubtitleFileId, fetchedSubtitleSource, isFetchedSubtitleSource } from "./subtitleSource";
import { mediaLanguageNameWithoutIntl, normalizeMediaLanguageCode } from "./mediaLanguageDisplay";
import { subtitlePieceKeys, type SubtitlePieces } from "./subtitlePieces";
import { uploadSubtitleWithPieces } from "./subtitleStore";
import { isKnownFrameRate, retimeFetchedSubtitle, subtitleTimingValue, type SubtitleRetimeVideo } from "./subtitleRetime";
import de from "./subtitleFetchCopy/de.json";
import en from "./subtitleFetchCopy/en.json";
import es from "./subtitleFetchCopy/es.json";
import fr from "./subtitleFetchCopy/fr.json";
import nl from "./subtitleFetchCopy/nl.json";

// The track-source helpers live in `subtitleSource.ts` (no translation files); this module keeps offering them.
export {
  ADDED_SUBTITLE_FILE_SOURCE,
  FETCHED_SUBTITLE_SOURCE,
  fetchedSubtitleFileId,
  fetchedSubtitleSource,
  isFetchedSubtitleSource,
  isRemovableSubtitleSource,
} from "./subtitleSource";

/**
 * The words of the "Get subtitles" flow, one copy for every client (UX-I18N-02): the translation files next to this
 * module (`subtitleFetchCopy/{en,fr,nl,de,es}.json`, key `subtitleFetch`), so the web UI package and a future phone/TV
 * screen read the same strings.
 */
export type SubtitleFetchCopy = (typeof en)["subtitleFetch"];
type SubtitleFetchCopyLanguage = "en" | "fr" | "nl" | "de" | "es";

const SUBTITLE_FETCH_COPY: Record<SubtitleFetchCopyLanguage, SubtitleFetchCopy> = {
  en: en.subtitleFetch,
  fr: fr.subtitleFetch,
  nl: nl.subtitleFetch,
  de: de.subtitleFetch,
  es: es.subtitleFetch,
};

/** The copy for a UI language tag (`"de-DE"` reads German); English for anything else. */
export const subtitleFetchCopy = (uiLanguage?: string | null): SubtitleFetchCopy =>
  SUBTITLE_FETCH_COPY[(uiLanguage || "en").slice(0, 2).toLowerCase() as SubtitleFetchCopyLanguage] ??
  SUBTITLE_FETCH_COPY.en;

/** The fields of a metadata-service subtitle candidate (`SubtitleCandidate`, `@space/shared/api`) this logic reads. */
export type SubtitleFetchCandidate = {
  fileId: number;
  language: string;
  hearingImpaired: boolean;
  foreignPartsOnly: boolean;
  release: string;
  fileName: string;
  downloadCount: number;
  /** The frame rate the subtitle was timed for; null or absent when unknown. */
  fps?: number | null;
  ready: boolean;
};

export type SubtitleFetchKind = "plain" | "hi" | "foreign";
export type SubtitleFetchCut = "directors-cut" | "extended" | "unrated";

/** A subtitle the movie or episode already has, as the library lists it. */
export type SubtitleFetchExistingTrack = {
  language: string | null | undefined;
  label: string | null | undefined;
  source?: string | null;
  /** The library's track id; a fetched track without one cannot be replaced from the list (PLAY-SUBGET-18). */
  id?: string | null;
  /** Its stored file in the vault, so a replacement can delete it (PLAY-SUBGET-07). */
  objectKey?: string | null;
  /** Its pieces in the vault, deleted with it (PLAY-TRACK-10). */
  pieces?: SubtitlePieces | null;
};

export type SubtitleFetchLabels = {
  /** "Hearing impaired" in the UI language. */
  hearingImpaired: string;
  /** "Foreign parts only" in the UI language. */
  foreignPartsOnly: string;
  cuts: Record<SubtitleFetchCut, string>;
};

/** The entry-name words of a copy (`buildSubtitleEntries` labels). */
export const subtitleFetchLabels = (copy: SubtitleFetchCopy): SubtitleFetchLabels => ({
  hearingImpaired: copy.hearingImpaired,
  foreignPartsOnly: copy.foreignPartsOnly,
  cuts: { "directors-cut": copy.directorsCut, extended: copy.extended, unrated: copy.unrated },
});

/** Fills a copy template's `{name}` slots ("Getting {language} subtitles"); an unknown slot stays as written. */
export const fillSubtitleFetchCopy = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

export type SubtitleFetchEntry = {
  /** Stable within one result: language tag, kind and cut. */
  key: string;
  /** The library's language code for the stored track ("pt" for the provider's "pt-br"). */
  language: string;
  /** The candidate's own language tag, lower-case ("pt-br"). */
  languageTag: string;
  kind: SubtitleFetchKind;
  cut: SubtitleFetchCut | null;
  /** What the list shows: "Spanish (Hearing impaired)", "French — Director's cut". */
  name: string;
  /** The name the added track gets: `name`, or "Spanish 2" when the media already has a track of that name. */
  trackName: string;
  /** The file the app picked (PLAY-SUBGET-06). */
  best: SubtitleFetchCandidate;
  /** Every file of the entry, best first ("Try another version" walks this, PLAY-SUBGET-07). */
  files: SubtitleFetchCandidate[];
  /** The copy already has a subtitle of this language and kind: one it came with ("file") or one fetched before. */
  already: "file" | "fetched" | null;
  /**
   * The fetched subtitle picking this entry replaces with another version (PLAY-SUBGET-18, -07), the first one when the
   * copy has several; null when `already` is not "fetched" or the track has no library id.
   */
  replaces: FetchedSubtitleTrack | null;
};

export type BuildSubtitleEntriesInput = {
  candidates: readonly SubtitleFetchCandidate[];
  /** The library file's original name (`media_files.filename`), for the release ranking. */
  libraryFileName?: string | null;
  /** The library file's video frame rate (`media_files.frame_rate`, or the player's own reading), for the ranking. */
  libraryFrameRate?: number | null;
  existingTracks?: readonly SubtitleFetchExistingTrack[];
  uiLanguage: string;
  labels: SubtitleFetchLabels;
};

const KIND_ORDER: Record<SubtitleFetchKind, number> = { plain: 0, hi: 1, foreign: 2 };

/** Foreign-parts wins over hearing impaired (PLAY-SUBGET-16 notes). */
export const subtitleCandidateKind = (candidate: Pick<SubtitleFetchCandidate, "hearingImpaired" | "foreignPartsOnly">): SubtitleFetchKind =>
  candidate.foreignPartsOnly ? "foreign" : candidate.hearingImpaired ? "hi" : "plain";

const CUT_PATTERNS: ReadonlyArray<[SubtitleFetchCut, RegExp]> = [
  ["directors-cut", /director'?s?[ ._-]*cut|\bdc\b/i],
  ["extended", /\bextended\b/i],
  ["unrated", /\bunrated\b/i],
];

/** A genuinely different cut named in a release ("Director's cut", "Extended"), else null (PLAY-SUBGET-06). */
export const subtitleReleaseCut = (release: string): SubtitleFetchCut | null => {
  const text = release.replace(/[._]/g, " ");
  for (const [cut, pattern] of CUT_PATTERNS) if (pattern.test(text)) return cut;
  return null;
};

/** "pt-br" → "pt", "spa" → "es", "en" → "en"; "und" when unknown. */
export const subtitleLibraryLanguage = (tag: string) => {
  const lower = tag.trim().toLowerCase();
  const base = lower.split(/[-_]/)[0] ?? "";
  const normalized = normalizeMediaLanguageCode(base);
  return normalized === "und" ? base || "und" : normalized;
};

const displayNamesCache = new Map<string, Intl.DisplayNames>();
const languageName = (tag: string, uiLanguage: string) => {
  const locale = uiLanguage.trim() || "en";
  const [base = tag, region] = tag.split(/[-_]/);
  if (typeof Intl.DisplayNames !== "function") return mediaLanguageNameWithoutIntl(base, region, locale) ?? tag.toUpperCase();
  let names = displayNamesCache.get(locale);
  if (!names) {
    names = new Intl.DisplayNames([locale], { type: "language" });
    displayNamesCache.set(locale, names);
  }
  const bcp47 = region ? `${base}-${region.toUpperCase()}` : base;
  try {
    const name = names.of(bcp47)?.trim();
    if (name && name.toLowerCase() !== bcp47.toLowerCase()) return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch {
    // An invalid tag falls through to the raw code.
  }
  return tag.toUpperCase();
};

/** Disc or download formats named in a file name, most specific first. */
const FORMAT_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ["remux", /\bremux\b/i],
  ["blu-ray", /\b(blu[ -]?ray|bd)\b/i],
  ["web-dl", /\bweb[ -]?dl\b/i],
  ["web", /\bweb\b/i],
  ["hdtv", /\bhdtv\b/i],
  ["dvd", /\bdvd(rip|r)?\b/i],
];

/** What a file name says about the copy: its trailing version tag (`-WORD`), disc or download format and resolution. */
type FileNameFacts = { versionTag: string | null; format: string | null; resolution: string | null };

const fileNameFacts = (name: string | null | undefined): FileNameFacts => {
  const stem = (name ?? "").trim().replace(/\.(mkv|mp4|avi|m4v|mov|webm|srt|ass|ssa|vtt|sub)$/i, "");
  const text = stem.replace(/[._]/g, " ");
  const versionTagMatch = /-([a-z0-9]+)(?:\[[^\]]*\])?$/i.exec(stem.replace(/\s+/g, "."));
  const format = FORMAT_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
  const resolution = /\b(2160|1080|720|576|480)[pi]\b/i.exec(text)?.[1] ?? (/\b4k\b/i.test(text) ? "2160" : null);
  return { versionTag: versionTagMatch?.[1]?.toLowerCase() ?? null, format, resolution };
};

/** Two frame rates within this many frames a second are the same (23.976 and 23.98 name one rate). */
const FRAME_RATE_TOLERANCE = 0.05;

/**
 * How well a subtitle file was made for the user's copy: version tag, then format, then frame rate (skipped unless
 * both are known), then resolution. A different frame rate drifts further from the video every minute, so it outranks
 * the resolution, which does not change the timing.
 */
const matchScore = (library: FileNameFacts, libraryFrameRate: number | null | undefined, candidate: SubtitleFetchCandidate) => {
  const own = [fileNameFacts(candidate.release), fileNameFacts(candidate.fileName)];
  let score = 0;
  if (library.versionTag && own.some((facts) => facts.versionTag === library.versionTag)) score += 100;
  if (library.format && own.some((facts) => facts.format === library.format)) score += 10;
  if (
    isKnownFrameRate(libraryFrameRate) &&
    isKnownFrameRate(candidate.fps) &&
    Math.abs(candidate.fps - libraryFrameRate) < FRAME_RATE_TOLERANCE
  )
    score += 5;
  if (library.resolution && own.some((facts) => facts.resolution === library.resolution)) score += 1;
  return score;
};

/** The files of one entry, best first (PLAY-SUBGET-14). */
export const rankSubtitleCandidates = (
  candidates: readonly SubtitleFetchCandidate[],
  libraryFileName?: string | null,
  libraryFrameRate?: number | null
): SubtitleFetchCandidate[] => {
  const library = fileNameFacts(libraryFileName);
  return candidates
    .map((candidate) => ({ candidate, score: matchScore(library, libraryFrameRate, candidate) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.candidate.downloadCount - a.candidate.downloadCount ||
        Number(b.candidate.ready) - Number(a.candidate.ready) ||
        a.candidate.fileId - b.candidate.fileId
    )
    .map(({ candidate }) => candidate);
};

const existingTrackKind = (label: string, labels: SubtitleFetchLabels): SubtitleFetchKind => {
  const lower = label.toLowerCase();
  if (lower.includes(labels.foreignPartsOnly.toLowerCase()) || /\b(forced|foreign)\b/.test(lower)) return "foreign";
  if (lower.includes(labels.hearingImpaired.toLowerCase()) || /\b(sdh|hi|cc|hearing)\b/.test(lower)) return "hi";
  return "plain";
};

/** `name`, or "name 2", "name 3"… when the media already has a subtitle of that name (PLAY-SUBGET-17, -18). */
export const uniqueSubtitleTrackName = (name: string, takenLabels: Iterable<string | null | undefined>) => {
  const taken = new Set<string>();
  for (const label of takenLabels) if (label) taken.add(label.trim().toLowerCase());
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n += 1) {
    const candidate = `${name} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
};

export const buildSubtitleEntries = ({
  candidates,
  libraryFileName,
  libraryFrameRate,
  existingTracks = [],
  uiLanguage,
  labels,
}: BuildSubtitleEntriesInput): SubtitleFetchEntry[] => {
  const groups = new Map<string, { tag: string; kind: SubtitleFetchKind; cut: SubtitleFetchCut | null; files: SubtitleFetchCandidate[] }>();
  for (const candidate of candidates) {
    const tag = candidate.language.trim().toLowerCase();
    if (!tag) continue;
    const kind = subtitleCandidateKind(candidate);
    const cut = subtitleReleaseCut(candidate.release) ?? subtitleReleaseCut(candidate.fileName);
    const key = `${tag}|${kind}|${cut ?? ""}`;
    const group = groups.get(key) ?? { tag, kind, cut, files: [] };
    group.files.push(candidate);
    groups.set(key, group);
  }

  const existing = existingTracks.map((track) => ({
    language: subtitleLibraryLanguage(track.language ?? ""),
    kind: existingTrackKind(track.label ?? "", labels),
    fetched: isFetchedSubtitleSource(track.source),
    track,
  }));
  const takenLabels = existingTracks.map((track) => track.label);

  const entries = [...groups.entries()].map(([key, group]): SubtitleFetchEntry => {
    const language = subtitleLibraryLanguage(group.tag);
    const base = languageName(group.tag, uiLanguage);
    const kindName = group.kind === "hi" ? labels.hearingImpaired : group.kind === "foreign" ? labels.foreignPartsOnly : null;
    const withKind = kindName ? `${base} (${kindName})` : base;
    const name = group.cut ? `${withKind} — ${labels.cuts[group.cut]}` : withKind;
    const files = rankSubtitleCandidates(group.files, libraryFileName, libraryFrameRate);
    const matches = existing.filter((track) => track.language === language && track.kind === group.kind);
    const already = matches.some((track) => track.fetched) ? "fetched" : matches.length > 0 ? "file" : null;
    const fetched = matches.find((match) => match.fetched && match.track.id)?.track;
    return {
      key,
      language,
      languageTag: group.tag,
      kind: group.kind,
      cut: group.cut,
      name,
      trackName: uniqueSubtitleTrackName(name, takenLabels),
      best: files[0]!,
      files,
      already,
      replaces: fetched
        ? {
            id: fetched.id!,
            language: fetched.language ?? language,
            label: fetched.label ?? name,
            source: fetched.source ?? "",
            objectKey: fetched.objectKey ?? null,
            pieces: fetched.pieces ?? null,
          }
        : null,
    };
  });

  return entries.sort(
    (a, b) =>
      a.name.localeCompare(b.name, uiLanguage, { sensitivity: "base" }) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
  );
};

/** The metadata service's subtitle search for one film or episode: its catalog ID only, never the user's file (-14). */
export type SubtitleFetchRequest =
  | { type: "movie"; id: number }
  | { type: "tv"; id: number; season: number; episode: number };

type SubtitleFetchMedia = {
  type: string;
  catalogId: number | null;
  episodes: ReadonlyArray<{ id: string; seasonNumber: number; episodeNumber: number }>;
  files: ReadonlyArray<{ id: string; filename: string; season: number | null; episode: number | null; frameRate?: number | null }>;
  formats: ReadonlyArray<{ fileId: string; durationSeconds: number | null; isSource?: boolean }>;
  subtitleTracks: ReadonlyArray<{
    id: string;
    objectKey?: string | null;
    pieces?: SubtitlePieces | null;
    episodeId: string | null;
    language: string;
    label: string;
    source: string;
    derivedFromSubtitleId?: string | null;
  }>;
};

export type SubtitleFetchTarget = {
  request: SubtitleFetchRequest;
  libraryFileName: string | null;
  /** The file's video frame rate as the library stores it; null for a file added before it was recorded. */
  libraryFrameRate: number | null;
  /** The file's length in seconds (its source format's), null when unknown: the retiming's sanity check (PLAY-SUBGET-26). */
  libraryDurationSeconds: number | null;
  existingTracks: SubtitleFetchExistingTrack[];
};

/** The video a fetched subtitle is retimed for (PLAY-SUBGET-26): the target's file, or none without a target. */
export const subtitleFetchVideo = (target: SubtitleFetchTarget | null): SubtitleRetimeVideo | null =>
  target ? { frameRate: target.libraryFrameRate, durationSeconds: target.libraryDurationSeconds } : null;

/**
 * What "Get subtitles" needs for a movie (`episodeId` null) or one episode: the search, the file name and frame rate to
 * rank against, the file's length, and the subtitles it already has (OCR twins are not tracks of their own). `catalogId`
 * is the film or show the user picked by title when the media has none (PLAY-SUBGET-24, `subtitleFetchNeedsTitle`).
 * Null without a catalog ID.
 */
export const subtitleFetchTarget = (
  media: SubtitleFetchMedia,
  episodeId: string | null,
  catalogId: number | null = media.catalogId
): SubtitleFetchTarget | null => {
  if (catalogId == null) return null;
  const existingTracks = media.subtitleTracks
    .filter((track) => (track.episodeId ?? null) === episodeId && !track.derivedFromSubtitleId)
    // The id and stored file let a fetched one be replaced from the list (PLAY-SUBGET-18).
    .map(({ id, language, label, source, objectKey, pieces }) => ({ id, language, label, source, objectKey, pieces }));
  let request: SubtitleFetchRequest;
  let file: SubtitleFetchMedia["files"][number] | undefined;
  if (!episodeId) {
    if (media.type === "tv") return null;
    request = { type: "movie", id: catalogId };
    file = media.files[0];
  } else {
    const episode = media.episodes.find((item) => item.id === episodeId);
    if (!episode) return null;
    request = { type: "tv", id: catalogId, season: episode.seasonNumber, episode: episode.episodeNumber };
    file = media.files.find((item) => item.season === episode.seasonNumber && item.episode === episode.episodeNumber);
  }
  // The source format's length, else the longest of the file's other formats (all cut from the same video).
  const formats = file ? media.formats.filter((format) => format.fileId === file.id && (format.durationSeconds ?? 0) > 0) : [];
  const libraryDurationSeconds =
    formats.find((format) => format.isSource === true)?.durationSeconds ??
    (formats.length > 0 ? Math.max(...formats.map((format) => format.durationSeconds ?? 0)) : null);
  return {
    request,
    libraryFileName: file?.filename ?? null,
    libraryFrameRate: file?.frameRate ?? null,
    libraryDurationSeconds,
    existingTracks,
  };
};

/** A film or show found by title, to search subtitles by when the media has no catalog id (PLAY-SUBGET-24). */
export type SubtitleTitleMatch = { catalogId: number; title: string; year: string | null };

/** How many title matches the user is shown; the metadata service's first page, best first. */
export const SUBTITLE_TITLE_MATCH_LIMIT = 8;

/**
 * The film or show search a subtitle search by title runs (the metadata service's anonymous title lookup, the same
 * one identification uses), or null when the media needs none: it has a catalog id, or it is a show and no episode with
 * season and episode numbers is playing. The query starts from the title the app shows, never the file name
 * (PLAY-SUBGET-14); the user can change it.
 */
export const subtitleFetchNeedsTitle = (
  media: SubtitleFetchMedia & { title: string },
  episodeId: string | null
): { type: "movie" | "tv"; query: string } | null => {
  if (media.catalogId != null) return null;
  if (media.type === "tv") {
    if (!episodeId || !media.episodes.some((item) => item.id === episodeId)) return null;
    return { type: "tv", query: media.title.trim() };
  }
  if (episodeId) return null;
  return { type: "movie", query: media.title.trim() };
};

/** The metadata service's title search results as the matches the user picks from. */
export const subtitleTitleMatches = (
  results: ReadonlyArray<{ id: number; title: string; year: string | null }>
): SubtitleTitleMatch[] =>
  results.slice(0, SUBTITLE_TITLE_MATCH_LIMIT).map((result) => ({ catalogId: result.id, title: result.title, year: result.year }));

/** "Alien (1979)", or the title alone without a year. */
export const subtitleTitleMatchLabel = (match: SubtitleTitleMatch) => (match.year ? `${match.title} (${match.year})` : match.title);

/** The text subtitle files "Add a subtitle file…" accepts (PLAY-SUBGET-23), for the file picker's filter. */
export const SUBTITLE_FILE_EXTENSIONS = ["srt", "ass", "ssa", "vtt"] as const;

/** The format of a subtitle file name ("srt", "ass", "ssa", "vtt"), or null when it isn't one of those. */
export const subtitleFileFormat = (fileName: string): string | null => {
  const extension = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase() ?? "";
  return (SUBTITLE_FILE_EXTENSIONS as readonly string[]).includes(extension) ? extension : null;
};

// SRT cues are HH:MM:SS,mmm; WebVTT cues are MM:SS.mmm or HH:MM:SS.mmm.
const SUBTITLE_CUE_TIMING = /(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}/;

/** Whether `content` reads as a subtitle of `format`: timed cues for SRT and WebVTT, dialogue lines for ASS/SSA. */
export const readableSubtitleText = (content: string, format: string) => {
  const text = content.replace(/^\uFEFF/, "");
  if (format === "ass" || format === "ssa") return /^\s*Dialogue\s*:/im.test(text);
  if (format === "vtt" || format === "srt") return SUBTITLE_CUE_TIMING.test(text);
  return false;
};

/** A picked file that is not a subtitle we can read: nothing was stored ("This file isn't a subtitle we can read"). */
export class UnreadableSubtitleFileError extends Error {
  constructor(fileName: string) {
    super(`unreadable subtitle file: ${fileName}`);
    this.name = "UnreadableSubtitleFileError";
  }
}

/** A subtitle track to add: its whole stored file and, once cut, its pieces (null: the runtime cuts them later). */
export type NewSubtitleTrack = {
  language: string;
  label: string;
  objectKey: string;
  format: string;
  source: string;
  pieces: SubtitlePieces | null;
};

export type StoreSubtitleFileDeps = Pick<StoreFetchedSubtitleDeps, "upload" | "addTrack" | "rememberChoice"> & {
  uiLanguage: string;
  /** The names the movie or episode's subtitles already have (a taken name gets a number, PLAY-SUBGET-18). */
  takenLabels: Iterable<string | null | undefined>;
  /** The language of the subtitle's text (the ingest's detection, `detectSubtitleLanguage`); null when unsure. */
  detectLanguage: (text: string) => Promise<string | null>;
};

export type StoredSubtitleFile = { language: string; label: string; format: string; source: string };

/**
 * "Add a subtitle file…" (PLAY-SUBGET-23): check the file reads as a subtitle → detect its language → encrypt and
 * store it → add the track named by its language in the app's language (or by the file name when the language can't
 * be told) → remember it as the title's subtitle (PLAY-SUBGET-19). Throws `UnreadableSubtitleFileError` before storing
 * anything when the file isn't a readable .srt, .ass, .ssa or .vtt.
 */
export const storeSubtitleFile = async (
  file: { name: string; content: string },
  deps: StoreSubtitleFileDeps
): Promise<StoredSubtitleFile> => {
  const format = subtitleFileFormat(file.name);
  if (!format || !readableSubtitleText(file.content, format)) throw new UnreadableSubtitleFileError(file.name);
  const detected = await deps.detectLanguage(file.content).catch(() => null);
  const language = detected ? subtitleLibraryLanguage(detected) : "und";
  const stem = file.name.trim().replace(/^.*[\\/]/, "").replace(/\.[a-z0-9]+$/i, "").trim() || file.name;
  const name = language === "und" ? stem : languageName(language, deps.uiLanguage);
  const label = uniqueSubtitleTrackName(name, deps.takenLabels);
  const { objectKey, pieces } = await uploadSubtitleWithPieces(file.content, format, deps);
  const stored = { language, label, format, source: ADDED_SUBTITLE_FILE_SOURCE };
  await deps.addTrack({ ...stored, objectKey, pieces });
  await deps.rememberChoice({ language, format, source: ADDED_SUBTITLE_FILE_SOURCE });
  return stored;
};

export type StoreFetchedSubtitleDeps = {
  /** The subtitle file, through the metadata service (`MetadataClient.subtitleFile`). */
  download: (fileId: number) => Promise<{ format: string; content: string }>;
  /** Encrypts and uploads the text to the user's vault, next to the media's other objects; returns its key. */
  upload: (content: string, format: string) => Promise<string>;
  addTrack: (track: NewSubtitleTrack) => Promise<void>;
  /** Makes it the film's or show's remembered subtitle (PLAY-SUBGET-19, `subtitlePickPatch`). */
  rememberChoice: (choice: { language: string; format: string; source: string }) => Promise<void>;
  /**
   * The video it is fetched for (`subtitleFetchVideo`): a file timed at another speed is retimed to it before it is
   * stored (PLAY-SUBGET-26). Null when unknown: stored as downloaded.
   */
  video: SubtitleRetimeVideo | null;
  /**
   * Records the frame rate the stored file's timing follows (`subtitleTimingKey(objectKey)` → `subtitleTimingValue`),
   * so playback never retimes it again (PLAY-SUBGET-26). Called after `upload`, before `addTrack`.
   */
  writeTiming: (objectKey: string, value: string) => Promise<void>;
};

/**
 * Download → retime to the video's speed (PLAY-SUBGET-26) → encrypt and store → add the track under the entry's name →
 * remember it (PLAY-SUBGET-01, -17, -19).
 * An aborted `signal` (Escape in the player, PLAY-SUBGET-02) stops before the next step: the downloaded file is
 * dropped and no track is added.
 */
export const storeFetchedSubtitle = async (
  entry: SubtitleFetchEntry,
  report: (stage: "downloading" | "saving") => void,
  deps: StoreFetchedSubtitleDeps,
  signal?: AbortSignal
): Promise<void> => {
  report("downloading");
  const downloaded = await deps.download(entry.best.fileId);
  const file = retimeFetchedSubtitle(downloaded, deps.video, entry.best.fps);
  signal?.throwIfAborted();
  report("saving");
  const { objectKey, pieces } = await uploadSubtitleWithPieces(file.content, file.format, deps, signal);
  signal?.throwIfAborted();
  await deps.writeTiming(objectKey, subtitleTimingValue(file === downloaded ? entry.best.fps : deps.video?.frameRate));
  await deps.addTrack({
    language: entry.language,
    label: entry.trackName,
    objectKey,
    format: file.format,
    source: fetchedSubtitleSource(entry.best.fileId),
    pieces,
  });
  await deps.rememberChoice({ language: entry.language, format: file.format, source: fetchedSubtitleSource(entry.best.fileId) });
};

/** A fetched subtitle of the film or episode, as the library lists it ("Try another version", PLAY-SUBGET-07). */
export type FetchedSubtitleTrack = {
  id: string;
  language: string;
  label: string;
  source: string;
  /** Its stored file in the vault; null or absent when the library has none recorded. */
  objectKey?: string | null;
  /** Its pieces in the vault (PLAY-TRACK-10). */
  pieces?: SubtitlePieces | null;
};

/**
 * "Try another version" (PLAY-SUBGET-07): the file that comes after the one `track` holds, in its entry's ranked list
 * (PLAY-SUBGET-06, -14), or null when none is left. The entry is the one listing the track's file, else the one with
 * the track's language, kind and name ("Spanish 2" reads "Spanish"). A track fetched before its file was recorded held
 * its entry's best file then.
 */
export const nextSubtitleVersion = (
  entries: readonly SubtitleFetchEntry[],
  track: FetchedSubtitleTrack,
  labels: SubtitleFetchLabels
): { entry: SubtitleFetchEntry; file: SubtitleFetchCandidate } | null => {
  const fileId = fetchedSubtitleFileId(track.source);
  const language = subtitleLibraryLanguage(track.language);
  const kind = existingTrackKind(track.label, labels);
  const name = track.label.trim().replace(/\s+\d+$/, "").toLowerCase();
  const entry =
    (fileId !== null ? entries.find((item) => item.files.some((file) => file.fileId === fileId)) : undefined) ??
    entries.find((item) => item.language === language && item.kind === kind && item.name.toLowerCase() === name) ??
    entries.find((item) => item.language === language && item.kind === kind);
  if (!entry) return null;
  const at = fileId === null ? 0 : entry.files.findIndex((file) => file.fileId === fileId);
  const file = at === -1 ? entry.files[0] : entry.files[at + 1];
  return file ? { entry, file } : null;
};

export type ReplaceFetchedSubtitleDeps = StoreFetchedSubtitleDeps & {
  /** Deletes the old track from the library. */
  removeTrack: (trackId: string) => Promise<void>;
  /** Whether a library row still names this stored file (asked once the old track is gone). */
  objectInUse: (objectKey: string) => Promise<boolean>;
  /** Deletes a stored file from the vault (`/storage/delete`). */
  deleteObject: (objectKey: string) => Promise<void>;
  /** A stored file that could not be deleted: logged by the client, never shown (it only costs space). */
  onDeleteFailed?: (objectKey: string, error: unknown) => void;
};

// A stored file nothing in the library names is deleted at once rather than left to the orphan sweep (#2449).
// Failing here never fails the replace: the subtitle is already swapped.
export const releaseUnusedObject = async (
  objectKey: string,
  deps: Pick<ReplaceFetchedSubtitleDeps, "objectInUse" | "deleteObject" | "onDeleteFailed">
) => {
  try {
    if (await deps.objectInUse(objectKey)) return;
    await deps.deleteObject(objectKey);
  } catch (error) {
    deps.onDeleteFailed?.(objectKey, error);
  }
};

/** Deletes a subtitle's stored file and its pieces, each once nothing in the library names it. */
export const releaseSubtitleObjects = async (
  subtitle: { objectKey?: string | null; pieces?: SubtitlePieces | null },
  deps: Pick<ReplaceFetchedSubtitleDeps, "objectInUse" | "deleteObject" | "onDeleteFailed">
) => {
  const keys = [subtitle.objectKey, ...subtitlePieceKeys(subtitle.pieces)].filter((key): key is string => !!key);
  await Promise.all(keys.map((key) => releaseUnusedObject(key, deps)));
};

/**
 * Puts `file` in place of `track` (PLAY-SUBGET-07): download → retime (PLAY-SUBGET-26) → encrypt and store → add it under the same name and
 * language → drop the old track → delete the old stored file when nothing else names it → remember it, so the film
 * keeps one track of that name and no file is left behind. An aborted `signal` or a failure leaves the old track and
 * its file as they were; a new file stored before that is deleted again.
 */
export const replaceFetchedSubtitle = async (
  track: FetchedSubtitleTrack,
  file: SubtitleFetchCandidate,
  report: (stage: "downloading" | "saving") => void,
  deps: ReplaceFetchedSubtitleDeps,
  signal?: AbortSignal
): Promise<void> => {
  report("downloading");
  const fetched = await deps.download(file.fileId);
  const downloaded = retimeFetchedSubtitle(fetched, deps.video, file.fps);
  signal?.throwIfAborted();
  report("saving");
  const release = (key: string) => releaseUnusedObject(key, deps);
  const { objectKey, pieces } = await uploadSubtitleWithPieces(downloaded.content, downloaded.format, { upload: deps.upload, release }, signal);
  try {
    await deps.writeTiming(objectKey, subtitleTimingValue(downloaded === fetched ? file.fps : deps.video?.frameRate));
    signal?.throwIfAborted();
    await deps.addTrack({
      language: track.language,
      label: track.label,
      objectKey,
      format: downloaded.format,
      source: fetchedSubtitleSource(file.fileId),
      pieces,
    });
  } catch (error) {
    await releaseSubtitleObjects({ objectKey, pieces }, deps);
    throw error;
  }
  await deps.removeTrack(track.id);
  if (track.objectKey !== objectKey) await releaseSubtitleObjects(track, deps);
  await deps.rememberChoice({ language: track.language, format: downloaded.format, source: fetchedSubtitleSource(file.fileId) });
};
