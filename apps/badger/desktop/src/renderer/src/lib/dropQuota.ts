/**
 * What dropped files would add to the account's storage, judged before the import window opens (INGS-QUOTA-01). Only
 * their names and sizes are known then: no catalog match, no length, so the check at Add stays the exact one.
 */
import type { StorageUpgradeItem } from "@space/desktop-shell/components";
import { foldSearchText } from "@space/shared/fuzzySearch";
import type { MediaDetails, MediaRow } from "@space/shared/libraryTypes";
import { estimateImportItemBytes, type ImportQuotaItemInput } from "@/lib/importQuota";
import { parseFilename } from "@/lib/parseMediaFilename";

export type DroppedFile = { path: string; name: string; size: number; kind: "video" | "subtitle" };

/** One film or episode of a drop, and its video files. */
export type DropQuotaItem = StorageUpgradeItem & { paths: string[]; episode: boolean };

const titleKey = (title: string) => foldSearchText(title).replace(/[^\p{L}\p{N}]+/gu, "");

/** The library titles these files may already belong to: same title, in the library's language or the original one. */
export const titlesNamedBy = (files: DroppedFile[], media: MediaRow[]): MediaRow[] => {
  const named = new Set(files.map((file) => titleKey(parseFilename(file.name).title ?? "")).filter(Boolean));
  return media.filter((row) => named.has(titleKey(row.title)) || named.has(titleKey(row.originalTitle ?? "")));
};

/**
 * One item per film or episode, sized with the copies this computer makes. Two files of the same quality count once, as
 * the import keeps one of them; a file the library already holds counts for nothing.
 */
export const dropQuotaItems = (
  files: DroppedFile[],
  stored: Pick<MediaDetails, "files">[],
  outputs: ImportQuotaItemInput["outputs"],
): DropQuotaItem[] => {
  // An import records the whole path it read a file from.
  const storedFiles = new Set(
    stored.flatMap((details) => details.files.map((file) => `${file.originalSizeBytes ?? ""}|${file.filename.split(/[\\/]/).pop()}`)),
  );
  const slots = new Map<string, { label: string; name?: string; episode: boolean; files: Array<{ file: DroppedFile; quality: string | null }> }>();
  for (const file of files) {
    if (file.kind !== "video" || storedFiles.has(`${file.size}|${file.name}`)) continue;
    const parsed = parseFilename(file.name);
    const title = parsed.title?.trim() ?? "";
    const episode = parsed.episode !== undefined;
    const slot = episode
      ? `S${String(parsed.season ?? 1).padStart(2, "0")}E${String(parsed.episode).padStart(2, "0")}`
      : `${parsed.year ?? ""}|${parsed.part ?? ""}`;
    // Without a title ("S01E02.mkv") only the folder tells two shows apart.
    const owner = titleKey(title) || file.path.slice(0, -file.name.length);
    const key = `${owner}|${slot}`;
    const resolution = typeof parsed.resolution === "string" ? parsed.resolution : null;
    const group = slots.get(key) ?? {
      label: title ? (episode ? `${title} – ${slot}` : title) : file.name,
      name: title && !episode ? title : undefined,
      episode,
      files: [],
    };
    group.files.push({ file, quality: resolution === "4k" ? "2160p" : resolution });
    slots.set(key, group);
  }
  return [...slots].map(([id, slot]) => {
    const largest = new Map<string | null, number>();
    for (const { file, quality } of slot.files) largest.set(quality, Math.max(largest.get(quality) ?? 0, file.size));
    return {
      id,
      label: slot.label,
      name: slot.name,
      episode: slot.episode,
      paths: slot.files.map(({ file }) => file.path),
      bytes: estimateImportItemBytes({
        sources: [...largest].map(([quality, sizeBytes]) => ({ sizeBytes, quality, durationSeconds: null })),
        outputs,
        mediaType: slot.episode ? "tv" : "movie",
      }),
    };
  });
};
