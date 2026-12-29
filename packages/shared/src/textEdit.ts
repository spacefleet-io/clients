/**
 * LIB-LANG-04: the description and episode texts the user typed for one title, kept as a library-wide setting
 * (`text_edit_v1:<media id>`) next to the title edit. Every app shows them in place of the catalogue's texts, which
 * otherwise win over the library's own row (LIB-LANG-01). A field of its own, not part of `title_edit_v2`: an older
 * app rewrites that value from the fields it knows and would drop these.
 */
export const TEXT_EDIT_KEY_PREFIX = "text_edit_v1:";

export const textEditKey = (mediaId: string) => `${TEXT_EDIT_KEY_PREFIX}${mediaId}`;
export const mediaIdOfTextEditKey = (key: string): string | null =>
  key.startsWith(TEXT_EDIT_KEY_PREFIX) ? key.slice(TEXT_EDIT_KEY_PREFIX.length) : null;

/** An absent field was never edited; an empty overview is one the user cleared. */
export type EpisodeTextEdit = { name?: string; overview?: string };
export type TextEdit = {
  overview?: string;
  /** By `<season>:<episode>`, the key the localized texts use too. */
  episodes: Record<string, EpisodeTextEdit>;
};

export type EpisodeTexts = { seasonNumber: number; episodeNumber: number; name: string; overview: string };
export type TitleTexts = { overview: string; episodes: readonly EpisodeTexts[] };

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** The stored edit; null when there is none, or it was cleared (`""`) or cannot be read. */
export const parseTextEdit = (value: string | null | undefined): TextEdit | null => {
  if (!value) return null;
  let raw: Record<string, unknown> | null;
  try {
    raw = asRecord(JSON.parse(value));
  } catch {
    return null;
  }
  if (!raw || raw.v !== 1) return null;
  const episodes: Record<string, EpisodeTextEdit> = {};
  for (const [key, entry] of Object.entries(asRecord(raw.episodes) ?? {})) {
    const row = asRecord(entry);
    const name = typeof row?.name === "string" && row.name ? row.name : undefined;
    const overview = typeof row?.overview === "string" ? row.overview : undefined;
    if (name === undefined && overview === undefined) continue;
    episodes[key] = { ...(name === undefined ? {} : { name }), ...(overview === undefined ? {} : { overview }) };
  }
  const overview = typeof raw.overview === "string" ? raw.overview : undefined;
  if (overview === undefined && Object.keys(episodes).length === 0) return null;
  return { ...(overview === undefined ? {} : { overview }), episodes };
};

export const serializeTextEdit = (edit: TextEdit, updatedAt: string): string => JSON.stringify({ v: 1, ...edit, updatedAt });

/**
 * What a save of the edit form changed. `shown` is what the form opened with, `next` what it holds now. `record` is
 * the setting to store, the fields changed now merged over the `stored` edit; null when no text changed.
 * A blank episode name is not a change: an episode always has a name.
 */
export const textEditChange = (
  shown: TitleTexts,
  next: TitleTexts,
  updatedAt: string,
  stored: TextEdit | null
): { overview?: string; episodes: Record<string, EpisodeTextEdit>; record: string | null } => {
  const nextOverview = next.overview.trim();
  const overview = nextOverview === shown.overview.trim() ? undefined : nextOverview;
  const shownByKey = new Map(shown.episodes.map((episode) => [`${episode.seasonNumber}:${episode.episodeNumber}`, episode]));
  const episodes: Record<string, EpisodeTextEdit> = {};
  for (const episode of next.episodes) {
    const key = `${episode.seasonNumber}:${episode.episodeNumber}`;
    const before = shownByKey.get(key);
    if (!before) continue;
    const name = episode.name.trim();
    const synopsis = episode.overview.trim();
    const change: EpisodeTextEdit = {
      ...(name && name !== before.name.trim() ? { name } : {}),
      ...(synopsis !== before.overview.trim() ? { overview: synopsis } : {}),
    };
    if (Object.keys(change).length > 0) episodes[key] = change;
  }
  const changed = overview === undefined ? {} : { overview };
  if (overview === undefined && Object.keys(episodes).length === 0) return { episodes, record: null };
  const merged = { ...stored?.episodes };
  for (const [key, change] of Object.entries(episodes)) merged[key] = { ...merged[key], ...change };
  return { ...changed, episodes, record: serializeTextEdit({ ...stored, ...changed, episodes: merged }, updatedAt) };
};
