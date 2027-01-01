/** An in-memory server and small EPUB files for the tests of an import, here and in the apps. */
import { strToU8, zipSync, type Zippable } from "fflate";
import jpeg from "jpeg-js";
import type { DodoImportTransport } from "../src/importer";
import { openDodoLibrary } from "../src/library";

export const createFakeServer = () => {
  const objects = new Map<string, Uint8Array>();
  const state = {
    version: 0,
    dbBytes: null as Uint8Array | null,
    publishes: 0,
    failPublishes: 0,
    /** Another device saves just before the next publish. */
    beforePublish: null as (() => void) | null,
    failUploadOnce: null as ((payload: number, placed: boolean) => boolean) | null,
    /** What the failed upload throws: by default a lost connection. */
    uploadError: new Error("fetch failed"),
    /** Awaited before each upload; a test holds an import here. */
    beforeUpload: null as (() => Promise<void>) | null,
  };
  const upload = async (_token: string, objectKey: string, payload: Uint8Array, options: { placementId?: string } = {}) => {
    await state.beforeUpload?.();
    if (state.failUploadOnce?.(payload.length, Boolean(options.placementId))) {
      state.failUploadOnce = null;
      throw state.uploadError;
    }
    const key = options.placementId ? `media/${options.placementId}/${objectKey}` : objectKey;
    objects.set(key, payload);
    return key;
  };
  const transport = {
    upload,
    openUploadSession: (token: string, { placementId }: { placementId: string }) => ({
      upload: (objectKey: string, payload: Uint8Array) => upload(token, objectKey, payload, { placementId }),
      close: async () => {},
    }),
    fetchSnapshot: async () => (state.dbBytes ? { snapshotVersion: state.version, dbBytes: state.dbBytes } : null),
    publishSnapshot: async ({ dbBytes, baseVersion }: { dbBytes: Uint8Array; baseVersion: number }) => {
      state.beforePublish?.();
      state.beforePublish = null;
      if (state.failPublishes > 0) {
        state.failPublishes -= 1;
        throw new Error("fetch failed");
      }
      if (baseVersion !== state.version) throw Object.assign(new Error(`library_db_conflict: base ${baseVersion}, server ${state.version}`), { status: 409 });
      state.version += 1;
      state.publishes += 1;
      state.dbBytes = new Uint8Array(dbBytes);
      return { version: state.version, snapshotId: `s${state.version}`, manifest: {}, stateHash: null, lastOpId: null };
    },
    // Only what the importer reads of each call is there.
  } as unknown as DodoImportTransport;
  const library = () => {
    const db = openDodoLibrary(state.dbBytes);
    const all = (sql: string) => db.prepare(sql).all() as Array<Record<string, string | number | null>>;
    const read = {
      books: all("SELECT * FROM books ORDER BY title"),
      series: all("SELECT * FROM series"),
      files: all("SELECT * FROM book_files"),
      audiobooks: all("SELECT * FROM audiobooks"),
      chunks: all("SELECT * FROM book_file_chunks ORDER BY book_file_id, idx"),
      comicPages: all("SELECT * FROM comic_pages ORDER BY book_file_id"),
    };
    db.close();
    return read;
  };
  return { objects, state, transport, library };
};

const CONTAINER = `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>`;
/** A small EPUB of Jules Verne's; `more` adds files, `extra` metadata. */
export const epub = (title: string, more: Zippable = {}, extra = "") =>
  zipSync({
    "META-INF/container.xml": strToU8(CONTAINER),
    "b.opf": strToU8(
      `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>${title}</dc:title><dc:creator>Jules Verne</dc:creator>${extra}</metadata><manifest><item id="c" href="c.jpg" media-type="image/jpeg" properties="cover-image"/></manifest></package>`
    ),
    ...more,
  });
/** The cover `epub()` names, as its `c.jpg`. */
export const picture = () => new Uint8Array(jpeg.encode({ width: 60, height: 90, data: Buffer.alloc(60 * 90 * 4, 200) }, 90).data);
/** An EPUB under a lock Dodo does not know. */
export const LOCKED_EPUB = epub("Locked", {
  "META-INF/encryption.xml": strToU8(`<encryption xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:EncryptedData><e:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><e:CipherData><e:CipherReference URI="a.xhtml"/></e:CipherData></e:EncryptedData></encryption>`),
});

/** A CBZ of `pages` pages; `info` is the inside of its ComicInfo file. */
export const cbz = (info: string, pages = 1) =>
  zipSync({ ...Object.fromEntries(Array.from({ length: pages }, (_, n) => [`${n + 1}.jpg`, picture()])), "ComicInfo.xml": strToU8(`<ComicInfo>${info}</ComicInfo>`) });
