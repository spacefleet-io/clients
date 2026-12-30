/** The ids of an imported book and the library ops that add it: the same on every device. */
import type { BookAudio, BookChapter, BookFileChunk, BookFormat, BookKind, DodoLibraryOp } from "@space/dodo-library-db-definition";
import { contentShortId } from "@space/shared/contentId";
import type { BookInfo } from "./bookInfo";

/**
 * A book's ids come from its file's content, so the same file added twice, on any device, is one book. Its title and
 * author do not decide: the volumes of a badly tagged series often carry the same ones, and would hide each other.
 */
export const dodoBookIds = (fileHash: string) => ({ bookId: contentShortId("bk", fileHash), fileId: contentShortId("bf", fileHash) });

export const dodoSeriesId = (title: string): string => contentShortId("se", title.toLowerCase());

/** Where one piece of a book's file is stored. */
export const dodoChunkKey = (fileId: string, idx: number): string => `${fileId}/chunk-${String(idx).padStart(5, "0")}`;

export type NewBook = {
  info: BookInfo;
  kind: BookKind;
  file: { name: string; format: BookFormat; sizeBytes: number; sha256: string; chapters: readonly BookChapter[] | null; chunks: readonly BookFileChunk[] };
  audio: BookAudio | null;
  cover: { objectKey: string; thumbObjectKey: string | null } | null;
  now: number;
  /** The library already has this series: its row stays as it is. */
  hasSeries: (seriesId: string) => boolean;
};

export const newBookOps = ({ info, kind, file, audio, cover, now, hasSeries }: NewBook): DodoLibraryOp[] => {
  const { bookId, fileId } = dodoBookIds(file.sha256);
  const title = info.title ?? file.name.replace(/\.[^.]+$/, "");
  const seriesId = info.series ? dodoSeriesId(info.series.title) : null;
  const ops: DodoLibraryOp[] = [];
  if (info.series && seriesId && !hasSeries(seriesId)) {
    ops.push({ type: "series.upsert", payload: { id: seriesId, title: info.series.title, sortTitle: info.series.title } });
  }
  ops.push(
    {
      type: "book.upsert",
      payload: {
        id: bookId,
        kind,
        title,
        sortTitle: info.sortTitle ?? title,
        authors: info.authors,
        sortAuthor: info.sortAuthor,
        seriesId,
        seriesPosition: info.series?.position ?? null,
        language: info.language,
        publisher: info.publisher,
        publishedYear: info.publishedYear,
        isbn: info.isbn,
        description: info.description,
        coverObjectKey: cover?.objectKey ?? null,
        coverThumbObjectKey: cover?.thumbObjectKey ?? null,
        createdAt: now,
      },
    },
    {
      type: "book_file.upsert",
      payload: {
        file: { id: fileId, bookId, format: file.format, name: file.name, sizeBytes: file.sizeBytes, sha256: file.sha256, chapters: file.chapters, createdAt: now },
        chunks: file.chunks,
        audio,
      },
    }
  );
  return ops;
};
