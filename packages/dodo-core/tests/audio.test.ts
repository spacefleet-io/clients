/**
 * @test-id DODO-CORE-AUDIO-001
 * @level unit (real recordings made by testing/fixtures/audio/make.sh)
 * @req DODO-FMT-07[dodo]
 * @req DODO-FMT-08[dodo]
 * @why An audiobook's length, chapters and names come from the file itself, on the computer and on the phone, so both
 *      add the same book. A locked file has to be refused by name, and a film must not become a book.
 * @covers packages/dodo-core/src/audio.ts
 * @covers packages/library-import/src/audioFile.ts
 */
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { audiobookHash, describeAudio, groupAudioFiles, isFolderPicture, joinAudioParts, partFailure, placeAudioFile, splitPartFailure, type AudioPart } from "../src/audio";

const recording = (name: string) => new Uint8Array(readFileSync(path.join(import.meta.dir, "../testing/fixtures/audio", name)));
const sourceOf = (bytes: Uint8Array) => ({ size: bytes.length, read: async (offset: number, length: number) => bytes.slice(offset, offset + length) });
const read = (bytes: Uint8Array, name = "file.mp3") => describeAudio(sourceOf(bytes), name);
const latin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** A recording with these ID3v2.3 tags alone. */
const tagged = (tags: Record<string, string>) => {
  const sized = (length: number, bits: number) => [3, 2, 1, 0].map((place) => (length >> (bits * place)) & ((1 << bits) - 1));
  const frames = Object.entries(tags).flatMap(([id, text]) => {
    const body = [0, ...latin1(id === "COMM" ? `eng\0${text}` : text)];
    return [...latin1(id), ...sized(body.length, 8), 0, 0, ...body];
  });
  return new Uint8Array([...latin1("ID3"), 3, 0, 0, ...sized(frames.length, 7), ...frames, ...recording("unmarked.mp3")]);
};

/** `bytes` with every `from` replaced by `to`, of the same length. */
const withText = (bytes: Uint8Array, from: string, to: string) => latin1(Buffer.from(bytes).toString("latin1").replaceAll(from, to));

const part = (name: string, more: Partial<AudioPart> = {}): AudioPart => ({
  format: "mp3",
  name,
  sizeBytes: 10,
  durationMs: 1000,
  album: null,
  title: null,
  disc: null,
  track: null,
  chapters: [],
  narrators: [],
  info: { title: name, sortTitle: null, authors: [], sortAuthor: "", series: null, language: null, publisher: null, publishedYear: null, isbn: null, description: null },
  ...more,
});

describe("one file", () => {
  it("an M4B gives its names, length, chapters and cover", async () => {
    const book = (await read(recording("book.m4b"), "book.m4b"))!;
    expect(book).toMatchObject({
      format: "m4b",
      narrators: ["Ann Reader"],
      chapters: [
        { title: "Preliminary", startMs: 0 },
        { title: "The First Half-hour", startMs: 1500 },
      ],
      info: {
        title: "Around the Moon",
        authors: ["Jules Verne", "Louis Mercier"],
        sortAuthor: "Verne, Jules",
        publishedYear: 1870,
        description: "Three men & two dogs.",
      },
    });
    expect(book.durationMs).toBeGreaterThanOrEqual(4000);
    expect(book.durationMs).toBeLessThan(4200);
    expect((await book.readCover())?.slice(0, 2)).toEqual(new Uint8Array([0xff, 0xd8]));
  });

  it("an MP3 gives its chapters, its series and the narrator named as such", async () => {
    const book = (await read(recording("chapters.mp3")))!;
    expect(book.chapters.map(({ startMs }) => startMs)).toEqual([0, 1500]);
    expect(book.narrators).toEqual(["Bob Voice"]);
    expect(book.info.series).toEqual({ title: "Moon", position: 2.5 });
    expect(book.info.language).toBe("en");
    expect(await book.readCover()).toBeNull();
  });

  it("an MP3 that does not state its length is measured, and named after its file", async () => {
    const book = (await read(recording("unmarked.mp3"), "The Moon.mp3"))!;
    expect(book.durationMs).toBeGreaterThan(2900);
    expect(book.durationMs).toBeLessThan(3200);
    expect(book.info.title).toBe("The Moon");
  });

  it("someone listed as author and as composer wrote the book, and a narrator listed among the authors did not", async () => {
    const m4b = recording("book.m4b");
    const both = (await read(withText(m4b, "Louis Mercier", "Ann Reader   ")))!;
    expect([both.info.authors, both.narrators]).toEqual([["Jules Verne"], ["Ann Reader"]]);
    const alone = (await read(withText(m4b, "Jules Verne; Louis Mercier", "Ann Reader                ")))!;
    expect([alone.info.authors, alone.narrators]).toEqual([["Ann Reader"], []]);
  });

  it("the narrators a comment or the title names are not the authors, even listed as the album's artist", async () => {
    const shop = "Around the Moon - Jules Verne - 1870\r\n\r\nBy: Jules Verne\r\nNarrated by: Ann Reader, Bob Voice\r\nLength: 6 hrs";
    const copied = (await read(tagged({ TALB: "Around the Moon", TPE1: "Jules Verne", TPE2: "Ann Reader, Bob Voice", COMM: shop })))!;
    expect([copied.info.authors, copied.narrators]).toEqual([["Jules Verne"], ["Ann Reader", "Bob Voice"]]);
    const own = (await read(tagged({ TPE1: "Jules Verne", TPE2: "Jules Verne", COMM: "Narrated by: Jules Verne" })))!;
    expect([own.info.authors, own.narrators]).toEqual([["Jules Verne"], ["Jules Verne"]]);
    const titled = (await read(tagged({ TALB: "Around the Moon - Performed by Bob Voice (Unabridged)", TPE1: "Jules Verne" })))!;
    expect([titled.info.title, titled.info.authors, titled.narrators]).toEqual(["Around the Moon", ["Jules Verne"], ["Bob Voice"]]);
    const written = (await read(tagged({ TPE1: "Louis Mercier", TPE2: "Jules Verne", TCOM: "Jules Verne" })))!;
    expect(written.info.authors).toEqual(["Jules Verne"]);
  });

  it("names written with underscores for spaces are read with spaces", async () => {
    const book = (await read(tagged({ TALB: "AUTOUR_DE_LA_LUNE", TIT2: "01_CHAPITRE", TPE1: "JULES_VERNE" })))!;
    expect([book.album, book.title, book.info.title, book.info.authors]).toEqual(["AUTOUR DE LA LUNE", "01 CHAPITRE", "AUTOUR DE LA LUNE", ["JULES VERNE"]]);
  });

  it.each([
    ["Audible's sound track", withText(recording("book.m4b"), "mp4a", "aavd"), "locked_book: audible"],
    ["Audible's AAX", withText(recording("book.m4b"), "M4A ", "aax "), "locked_book: audible"],
    ["Audible's AAXC", withText(recording("book.m4b"), "isom", "aaxc"), "locked_book: audible"],
    ["Audible's AA", new Uint8Array([0, 0, 1, 0, 0x57, 0x90, 0x75, 0x36, 0, 0, 0, 0, 0]), "locked_book: audible"],
    ["an old iTunes purchase", withText(recording("book.m4b"), "mp4a", "drms"), "locked_book: apple"],
    ["a film", recording("film.mp4"), "not an audiobook file"],
    ["a file cut short in its header", recording("book.m4b").slice(0, 300), "not an audiobook file"],
    ["a download that stopped", recording("book.m4b").slice(0, -300), "not an audiobook file"],
    ["bytes that are no part of the file", new Uint8Array([...recording("book.m4b"), 0x5c, 0x30, 0x31, 0x30, 0x66, 0x72, 0x65, 0x65]), "not an audiobook file"],
  ])("refuses %s", async (_what, bytes, error) => {
    await expect(read(bytes)).rejects.toThrow(error);
  });

  it("leaves other kinds of file alone", async () => {
    for (const other of ["PK\u0003\u0004 a zip, so an EPUB", "%PDF-1.4 a document", "short", ""]) expect(await read(latin1(other))).toBeNull();
  });
});

describe("a set of MP3 files", () => {
  const file = (filePath: string, album: string | null = null, track: number | null = null, disc: number | null = null) => ({ path: filePath, album, track, disc });
  const grouped = (files: Array<ReturnType<typeof file>>) => groupAudioFiles(files, []).map((book) => [book.folder, book.files.map((each) => each.path)]);

  it("plays in the order of the track numbers, or of the names when these do not tell", () => {
    expect(grouped([file("B/a.mp3", "B", 2), file("B/b.mp3", "B", 1)])).toEqual([["B", ["B/b.mp3", "B/a.mp3"]]]);
    expect(grouped([file("B/10.mp3", "B", 1), file("B/9.mp3", "B", 1)])).toEqual([["B", ["B/9.mp3", "B/10.mp3"]]]);
    expect(grouped([file("B/2.mp3", "B", 1), file("B/1.mp3", "B")])).toEqual([["B", ["B/1.mp3", "B/2.mp3"]]]);
  });

  it("is one book across its disc folders, and one per album in a folder that holds several", () => {
    expect(grouped([file("Moon/CD 2/1.mp3", "Moon", 1), file("Moon/CD 1/1.mp3", "Moon", 1), file("Moon/CD 10/1.mp3", "Moon", 1)])).toEqual([
      ["Moon", ["Moon/CD 1/1.mp3", "Moon/CD 2/1.mp3", "Moon/CD 10/1.mp3"]],
    ]);
    expect(grouped([file("All/a.mp3", "One"), file("All/b.mp3", "Two"), file("All/c.mp3", "one")])).toEqual([
      ["All", ["All/a.mp3", "All/c.mp3"]],
      ["All", ["All/b.mp3"]],
    ]);
    expect(grouped([file("All/a.mp3", "One"), file("All/b.mp3")])).toEqual([["All", ["All/a.mp3", "All/b.mp3"]]]);
    expect(grouped([file("a.mp3"), file("X/a.mp3")])).toEqual([
      [null, ["a.mp3"]],
      ["X", ["X/a.mp3"]],
    ]);
  });

  it("takes the cover, folder or front picture of a folder that holds one book", () => {
    expect(["B/Cover.JPG", "folder.png", "B/CD 1/front.jpeg"].every(isFolderPicture)).toBe(true);
    expect(["B/back.jpg", "B/my cover.jpg", "cover/a.jpg", "cover.gif"].some(isFolderPicture)).toBe(false);
    const pictures = [{ path: "B/front.jpg" }, { path: "B/CD 1/cover.jpg" }, { path: "B/cover.jpg" }, { path: "cover.jpg" }];
    const pictureOf = (files: Array<ReturnType<typeof file>>) => groupAudioFiles(files, pictures).map(({ picture }) => picture?.path ?? null);
    expect(pictureOf([file("B/CD 1/1.mp3", "B")])).toEqual(["B/cover.jpg"]);
    expect(pictureOf([file("B/1.mp3", "One"), file("B/2.mp3", "Two")])).toEqual([null, null]);
    expect(pictureOf([file("C/1.mp3", "C")])).toEqual([null]);
  });

  it("keeps the place of a file it cannot read, and leaves an M4B out whatever its name", async () => {
    const place = (name: string) => placeAudioFile(Promise.resolve(sourceOf(recording(name))), "B/1.mp3");
    expect(await place("part-1.mp3")).toEqual({ path: "B/1.mp3", album: "Around the Moon", disc: null, track: 1 });
    expect(await place("book.m4b")).toBeNull();
    expect(await placeAudioFile(Promise.reject(new Error("gone")), "B/1.mp3")).toEqual({ path: "B/1.mp3", album: null, disc: null, track: null });
  });

  it("is placed from a few kilobytes, whatever its size: a phone reads a hundred of them before the import starts", async () => {
    const long = new Uint8Array(5_000_000);
    long.set(recording("part-1.mp3"));
    let bytesRead = 0;
    const source = sourceOf(long);
    const counted = {
      size: source.size,
      read: (offset: number, length: number) => {
        bytesRead += length;
        return source.read(offset, length);
      },
    };
    expect(await placeAudioFile(Promise.resolve(counted), "B/1.mp3")).toMatchObject({ track: 1 });
    expect(bytesRead).toBeLessThan(64 * 1024);
  });

  it("names the file at fault in an error, and gives it back", () => {
    expect(splitPartFailure(partFailure("B/2.mp3", new Error("bad")).message)).toEqual({ error: "bad", file: "B/2.mp3" });
    expect(splitPartFailure("bad")).toEqual({ error: "bad", file: null });
  });

  it("joins into one book with a chapter per file", async () => {
    const parts = [(await read(recording("part-1.mp3"), "01.mp3"))!, (await read(recording("part-2.mp3"), "02.mp3"))!];
    const book = joinAudioParts(parts, "folder");
    expect(book.info.title).toBe("Around the Moon");
    expect(book.durationMs).toBe(parts[0].durationMs + parts[1].durationMs);
    expect(book.chapters).toEqual([
      { title: "Chapter 1", startMs: 0 },
      { title: "Chapter 2", startMs: parts[0].durationMs },
    ]);
  });

  it("keeps the chapters a file holds, and names the others after their files when their titles are all the same", () => {
    const book = joinAudioParts(
      [part("01 Start.mp3", { title: "Moon" }), part("02.mp3", { title: "Moon", chapters: [{ title: "a", startMs: 0 }, { title: "b", startMs: 400 }] })],
      "Moon (Unabridged)"
    );
    expect(book.info.title).toBe("Moon");
    expect(book.chapters).toEqual([
      { title: "01 Start", startMs: 0 },
      { title: "a", startMs: 1000 },
      { title: "b", startMs: 1400 },
    ]);
  });

  it("is known by the content of its files, not by their order", () => {
    expect(audiobookHash(["b", "a"])).toBe(audiobookHash(["a", "b"]));
    expect(audiobookHash(["a", "b"])).toMatch(/^[0-9a-f]{64}$/);
    expect(audiobookHash(["a", "b"])).not.toBe(audiobookHash(["a", "c"]));
    expect(audiobookHash(["a"])).toBe("a");
  });
});

it("reaches no Node module, so the phone can read a recording too", async () => {
  const reached: string[] = [];
  const built = await Bun.build({
    entrypoints: [path.join(import.meta.dir, "../src/audio.ts")],
    target: "browser",
    plugins: [
      {
        name: "node-modules",
        setup: (build) => {
          build.onResolve({ filter: /.*/ }, ({ path: specifier }) => {
            if (!builtinModules.includes(specifier.replace(/^node:/, ""))) return undefined;
            reached.push(specifier);
            return { path: specifier, external: true };
          });
        },
      },
    ],
  });
  expect(built.success).toBe(true);
  expect(reached).toEqual([]);
});
