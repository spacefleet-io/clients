/**
 * The Keep mine / Replace table (INGS-EDIT-04): the stored version beside the dropped file, from real data only.
 * A value that cannot be read is null (shown as unknown); only a better value against a known one counts.
 */

export type SourceKind = "remux" | "bluray" | "web-dl" | "hdtv" | "dvd";

// Best first. Remux before Blu-ray: a remux name usually says Blu-ray too.
const SOURCE_PATTERNS: ReadonlyArray<[SourceKind, RegExp]> = [
  ["remux", /remux/i],
  ["bluray", /blu-?ray/i],
  ["web-dl", /web[ ._-]?dl/i],
  ["hdtv", /hdtv/i],
  ["dvd", /dvd/i],
];

/** The source a file name states (remux > Blu-ray > web download > TV recording > DVD); null when it states none. */
export const readSourceKind = (fileName: string): SourceKind | null =>
  SOURCE_PATTERNS.find(([, pattern]) => pattern.test(fileName))?.[0] ?? null;

const sourceRank = (kind: SourceKind): number => SOURCE_PATTERNS.length - SOURCE_PATTERNS.findIndex(([k]) => k === kind);

export type PictureCodec = "standard" | "sharper";

/** h264 is "Standard"; the newer codecs pack more picture per bit. */
const pictureCodec = (codec: string | null | undefined): PictureCodec | null => {
  const value = (codec ?? "").toLowerCase();
  if (value === "h264" || value === "avc") return "standard";
  if (value === "hevc" || value === "h265" || value === "av1" || value === "vp9") return "sharper";
  return null;
};

const codecRank = (codec: PictureCodec): number => (codec === "sharper" ? 1 : 0);

const roundMbps = (mbps: number): number => Math.round(mbps * 10) / 10;

export type StoredVersionFacts = {
  codec: string | null;
  bitrateKbps: number | null;
  sizeBytes: number | null;
  fileName: string;
};

export type DroppedFileFacts = {
  codec: string | null;
  sizeBytes: number | null;
  durationSeconds: number | null;
  /** "none": probed, no HDR; null: not probed for it. */
  hdr: "HDR10" | "HLG" | "none" | null;
  /** Channels of the file's first audio track. */
  audioChannels: number | null;
  fileName: string;
};

export type Picture = { codec: PictureCodec; mbps: number | null };
type Row<T> = { stored: T | null; dropped: T | null; droppedBetter: boolean };

export type VersionComparison = {
  picture: Row<Picture>;
  /** Nothing records the stored version's HDR: its side is always unknown. */
  hdr: Row<"HDR10" | "HLG" | "none">;
  /** Nothing records the stored version's channels: its side is always unknown. */
  audio: Row<number>;
  size: Row<number>;
  source: Row<SourceKind>;
  betterCount: number;
};

const pictureBetter = (stored: Picture | null, dropped: Picture | null): boolean => {
  if (!stored || !dropped) return false;
  if (codecRank(dropped.codec) !== codecRank(stored.codec)) return codecRank(dropped.codec) > codecRank(stored.codec);
  return stored.mbps !== null && dropped.mbps !== null && dropped.mbps > stored.mbps;
};

export const compareVersions = (stored: StoredVersionFacts, dropped: DroppedFileFacts): VersionComparison => {
  const storedCodec = pictureCodec(stored.codec);
  const droppedCodec = pictureCodec(dropped.codec);
  const storedPicture: Picture | null = storedCodec
    ? { codec: storedCodec, mbps: stored.bitrateKbps ? roundMbps(stored.bitrateKbps / 1000) : null }
    : null;
  const droppedMbps =
    dropped.sizeBytes && dropped.durationSeconds ? roundMbps((dropped.sizeBytes * 8) / dropped.durationSeconds / 1e6) : null;
  const droppedPicture: Picture | null = droppedCodec ? { codec: droppedCodec, mbps: droppedMbps } : null;

  const storedSource = readSourceKind(stored.fileName);
  const droppedSource = readSourceKind(dropped.fileName);

  const picture = { stored: storedPicture, dropped: droppedPicture, droppedBetter: pictureBetter(storedPicture, droppedPicture) };
  const source = {
    stored: storedSource,
    dropped: droppedSource,
    droppedBetter: Boolean(storedSource && droppedSource && sourceRank(droppedSource) > sourceRank(storedSource)),
  };
  return {
    picture,
    hdr: { stored: null, dropped: dropped.hdr, droppedBetter: false },
    audio: { stored: null, dropped: dropped.audioChannels, droppedBetter: false },
    // A bigger file is not a better one: size is never marked.
    size: { stored: stored.sizeBytes, dropped: dropped.sizeBytes, droppedBetter: false },
    source,
    betterCount: Number(picture.droppedBetter) + Number(source.droppedBetter),
  };
};

/** A length as the import writes it: "1 h 52 min", or "52 min" under an hour. */
export const formatImportLength = (seconds: number): string => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

/** A file size: "7.1 GB", or "850 MB" under a gigabyte. */
export const formatImportSize = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
