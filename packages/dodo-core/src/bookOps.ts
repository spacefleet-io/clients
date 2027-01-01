/** The ids of an imported book and the library ops that add it: the same on every device. */
import type { BookAudio, BookChapter, BookFileChunk, BookFormat, BookKind, ComicPageList, DodoLibraryOp } from "@space/dodo-library-db-definition";
import { contentShortId } from "@space/shared/contentId";
import { languageCode, titleOfFile, type BookInfo } from "./bookInfo";

/**
 * A book's ids come from its file's content, so the same file added twice, on any device, is one book. Its title and
 * author do not decide: the volumes of a badly tagged series often carry the same ones, and would hide each other.
 */
export const dodoBookIds = (fileHash: string) => ({ bookId: contentShortId("bk", fileHash), fileId: contentShortId("bf", fileHash) });

export const dodoSeriesId = (title: string): string => contentShortId("se", title.toLowerCase());

/** The stored language of the book a file (`?`) belongs to. Nothing for a comic or a recording, whose words Dodo does not judge. */
export const FILE_LANGUAGE_SQL = "SELECT b.id, b.language FROM books b JOIN book_files f ON f.book_id = b.id WHERE f.id = ? AND f.format IN ('epub', 'mobi', 'azw3', 'pdf')";
export type FileLanguageRow = { id: string; language: string | null };

/** A file added again changes nothing of its book but a language that turned out to be another one (DODO-FMT-14): nobody can choose it, so it came from the file. */
export const languageFixOps = (stored: FileLanguageRow | undefined, read: string | null): DodoLibraryOp[] =>
  stored && read && languageCode(read) !== (stored.language && languageCode(stored.language))
    ? [{ type: "book.language", payload: { id: stored.id, language: read } }]
    : [];

export type NewBook = {
  info: BookInfo;
  kind: BookKind;
  file: {
    name: string;
    format: BookFormat;
    sizeBytes: number;
    sha256: string;
    chapters: readonly BookChapter[] | null;
    pageList: ComicPageList | null;
    chunks: readonly BookFileChunk[];
  };
  audio: BookAudio | null;
  cover: { objectKey: string; thumbObjectKey: string | null } | null;
  now: number;
  /** The library already has this series: its row stays as it is. */
  hasSeries: (seriesId: string) => boolean;
};

export const newBookOps = ({ info, kind, file, audio, cover, now, hasSeries }: NewBook): DodoLibraryOp[] => {
  const { bookId, fileId } = dodoBookIds(file.sha256);
  const title = info.title ?? titleOfFile(file.name);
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
        pageList: file.pageList,
      },
    }
  );
  return ops;
};
