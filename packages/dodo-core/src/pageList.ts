/**
 * The list of a RAR comic's pages (DODO-FMT-13), for one that is in the library without it: the reader page finds it,
 * and the library keeps it. It goes there with `book_file.upsert`, which apps from before lists take too.
 */
import type { BookFileChunk, BookFormat, ComicPageList, DodoLibraryOp } from "@space/dodo-library-db-definition";

export type { ComicPageList };

/** Far above any real archive; what a crafted one may cost. */
export const MAX_COMIC_FILES = 20_000;

const isLength = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** `value` when it can be the list of an archive of `size` bytes: it comes from the book's file, or from the page that read it. */
export const pageListOf = (value: unknown, size: number): ComicPageList | null => {
  const { files: listed, pages, rightToLeft } = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(listed) || !Array.isArray(pages) || listed.length > MAX_COMIC_FILES || !pages.length || pages.length > listed.length) return null;
  const files: [number, number][] = [];
  let end = 0;
  for (const file of listed as unknown[]) {
    const [headBytes, packedBytes] = Array.isArray(file) ? (file as unknown[]) : [];
    if (!isLength(headBytes) || !isLength(packedBytes)) return null;
    end += headBytes + packedBytes;
    if (end > size) return null;
    files.push([headBytes, packedBytes]);
  }
  if (new Set(pages).size !== pages.length || !pages.every((page) => isLength(page) && page < files.length)) return null;
  return { rightToLeft: rightToLeft === true, files, pages: [...(pages as number[])] };
};

export type PageListRow = {
  id: string;
  book_id: string;
  format: BookFormat;
  name: string;
  size_bytes: number;
  sha256: string;
  chapters: string | null;
  created_at: number;
  idx: number;
  object_key: string;
  plain_offset: number;
  plain_size: number;
};

/** The file with its pieces, for `pageListOps`; nothing when it left the library or has its list. */
export const pageListRowsSql = (fileId: string): { sql: string; params: string[] } => ({
  sql: `SELECT f.id, f.book_id, f.format, f.name, f.size_bytes, f.sha256, f.chapters, f.created_at, c.idx, c.object_key, c.plain_offset, c.plain_size
    FROM book_files f JOIN book_file_chunks c ON c.book_file_id = f.id
    WHERE f.id = ? AND f.format = 'cbr' AND NOT EXISTS (SELECT 1 FROM comic_pages p WHERE p.book_file_id = f.id)
    ORDER BY c.idx`,
  params: [fileId],
});

/** Adds the list to the file, whose row and pieces stay as they are. */
export const pageListOps = (rows: readonly PageListRow[], pageList: ComicPageList): DodoLibraryOp[] => {
  const [file] = rows;
  if (!file) return [];
  const chunks: BookFileChunk[] = rows.map((row) => ({ idx: row.idx, objectKey: row.object_key, plainOffset: row.plain_offset, plainSize: row.plain_size }));
  return [
    {
      type: "book_file.upsert",
      payload: {
        file: {
          id: file.id,
          bookId: file.book_id,
          format: file.format,
          name: file.name,
          sizeBytes: file.size_bytes,
          sha256: file.sha256,
          chapters: file.chapters === null ? null : JSON.parse(file.chapters),
          createdAt: file.created_at,
        },
        chunks,
        audio: null,
        pageList,
      },
    },
  ];
};
