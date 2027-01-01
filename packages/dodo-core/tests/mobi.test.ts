/**
 * @test-id DODO-CORE-MOBI-001
 * @level unit
 * @req DODO-FMT-01[dodo]
 * @req DODO-FMT-03[dodo]
 * @req DODO-FMT-14[dodo]
 * @req DODO-READ-12[dodo]
 * @req DODO-SYNC-03[dodo]
 * @req DODO-SYNC-07[dodo]
 * @why A Kindle file is a list of records full of offsets, lengths and packed text, and comes from anywhere. Read wrong,
 *   its author, cover or text is lost; trusted blindly, a small crafted file keeps the app busy for ever or fills its
 *   memory.
 * @covers packages/dodo-core/src/mobi.ts, packages/dodo-core/src/mobiData.ts, packages/dodo-core/src/mobiIndex.ts, packages/dodo-core/src/mobiText.ts, packages/dodo-core/src/mobiSections.ts, packages/dodo-core/src/describe.ts, packages/dodo-core/src/bookInfo.ts, packages/dodo-core/testing/mobi.ts
 */
import { expect, test } from "bun:test";
import { zlibSync } from "fflate";
import { describeBook } from "../src/describe";
import { fromBestPart, isMobi, openMobi } from "../src/mobi";
import { readMobiChapters, readMobiContents, readMobiFlows, readMobiIndex } from "../src/mobiIndex";
import { textUnpacker } from "../src/mobiText";
import { kindle, kindleFile, kindleRecords, type KindleOptions } from "../testing/mobi";
import { passageIn } from "../testing/texts";

const text = `<html><body>${Array.from({ length: 400 }, (_, index) => `<p>Line ${index} of the café by the sea.</p>`).join("")}</body></html>`;
const about: NonNullable<KindleOptions["about"]> = [
  [100, "Jules Verne"], [100, "Jules Verne"], [100, "Mary Shelley"], [101, "Hetzel"], [103, "<p>One &amp; two</p><p>It&#8217;s</p>"],
  [104, "978-0-306-40615-7"], [106, "1870-03-20T00:00:00"], [201, 1], [503, "Twenty Thousand\n Leagues"], [524, "fr"],
];
const pictures = [Uint8Array.of(1, 1), Uint8Array.of(2, 2, 2)];
const sections = [{ head: "<html><body>", fragments: ["<p>é one</p>", "<p>two</p>"], tail: "</body></html>" }];

const readText = (file: Uint8Array) => fromBestPart(openMobi(file), (part) => part.decode(part.readText()));
/** The same file with one of its records changed. */
const changed = (options: KindleOptions, index: number, change: (record: DataView) => void) => {
  const records = kindleRecords(options);
  const record = records[index]!.slice();
  change(new DataView(record.buffer));
  return kindleFile(records.with(index, record));
};

test("knows a Kindle file by its content", () => {
  expect(isMobi(kindle({ text }))).toBe(true);
  for (const other of [new Uint8Array(), new TextEncoder().encode("PK a book"), new Uint8Array(100)]) expect(isMobi(other)).toBe(false);
});

test.each([6, 8] as const)("reads what a version %d file says about itself, and its cover", (version) => {
  const file = openMobi(kindle({ version, text, sections, about, resources: pictures, title: "Short name" }));
  expect(file.info).toEqual({
    title: "Twenty Thousand Leagues", sortTitle: null, authors: ["Jules Verne", "Mary Shelley"], sortAuthor: "Verne, Jules", series: null,
    language: "fr", publisher: "Hetzel", publishedYear: 1870, isbn: "9780306406157", description: "One & two\nIt’s",
  });
  expect(file.readCover(100)).toEqual(pictures[1]!);
  expect(file.readCover(2)).toBeNull();
  expect(file.parts.map((part) => part.version)).toEqual([version]);
});

test("falls back on the name and language of the header, and lives without a cover", () => {
  const file = openMobi(kindle({ text, title: "Käthe", encoding: 1252, about: [[201, 9]] }));
  expect(file.info).toMatchObject({ title: "Käthe", authors: [], sortAuthor: "", language: "en", isbn: null, publishedYear: null, description: null });
  expect(file.readCover(100)).toBeNull();
});

test.each([1, 2, 17480] as const)("unpacks text packed as %d, with and without what follows each record", (compression) => {
  for (const trailing of [false, true]) {
    for (const encoding of [1252, 65001] as const) expect(readText(kindle({ text, compression, trailing, encoding }))).toBe(text);
  }
});

test("prefers the newer form of a file that holds both, and reads the older when that one is damaged", () => {
  const options: KindleOptions = { text, about, resources: pictures, newer: { sections, compression: 2 } };
  const file = openMobi(kindle(options));
  expect(file.parts.map((part) => part.version)).toEqual([8, 6]);
  expect(readText(kindle(options))).toStartWith("<html><body></body></html><p>é one</p><p>two</p>");
  expect(file.resource(0)).toEqual(pictures[0]!);

  const newerStart = kindleRecords(options).findIndex((record) => new TextDecoder().decode(record) === "BOUNDARY") + 1;
  expect(readText(changed(options, newerStart, (head) => head.setUint16(0, 99)))).toBe(text);
  expect(readText(changed(options, newerStart, (head) => head.setUint32(16, 0)))).toBe(text);
});

test("reads the contents as a tree, and the tables of the newer form", () => {
  const { parts } = openMobi(kindle({
    version: 8, sections, flows: ["p{}"], guide: [{ type: "text", label: "Start", fragment: 1 }],
    contents: [{ label: "Première", target: [0, 3] }, { label: "Inside", level: 1, parent: 0, target: [1, 200] }, { label: "Second", position: 70_000 }],
  }));
  const [part] = parts;
  expect(readMobiContents(part!.record, part!.tables.contents!)).toEqual([
    { label: "Première", position: null, target: { fragment: 0, offset: 3 }, children: [{ label: "Inside", position: null, target: { fragment: 1, offset: 200 }, children: [] }] },
    { label: "Second", position: 70_000, target: null, children: [] },
  ]);
  const { entries } = readMobiIndex(part!.record, part!.tables.fragments!);
  expect(entries.map(({ name, tags }) => [Number(name), tags.get(6)])).toEqual([[12, [0, 13]], [25, [13, 10]]]);
  const guide = readMobiIndex(part!.record, part!.tables.guide!);
  expect(guide.entries.map(({ name, tags }) => [name, guide.labelAt(tags.get(1)?.[0]), tags.get(6)])).toEqual([["text", "Start", [1, 0]]]);
});

/** Each chapter of a file of the newer form, put together. */
const readChapters = (file: Uint8Array) => {
  const part = openMobi(file).parts[0]!;
  const [chapters] = readMobiFlows(part, part.readText());
  return readMobiChapters(part, chapters.length).map(({ offset, length, fragments }) => {
    let text = part.decode(chapters.subarray(offset, offset + length));
    // Letters and bytes are the same thing in these texts.
    for (const piece of fragments) text = text.slice(0, piece.insertAt) + part.decode(chapters.subarray(piece.offset, piece.offset + piece.length)) + text.slice(piece.insertAt);
    return text;
  });
};

test("puts each chapter of the newer form together from its pieces", () => {
  const chapters = [
    { head: "<html><body>", fragments: ["<p>one</p>", "<p>two</p>", "<p>three</p>"], tail: "</body></html>" },
    { head: "<html><body>", fragments: [], tail: "<hr/></body></html>" },
    { head: "<html><body>", fragments: ["<p>four</p>"], tail: "</body></html>" },
  ];
  const whole = chapters.map(({ head, fragments, tail }) => head + fragments.join("") + tail);
  expect(readChapters(kindle({ version: 8, sections: chapters, flows: ["p{}", "<svg/>"] }))).toEqual(whole);

  const part = openMobi(kindle({ version: 8, sections: chapters, flows: ["p{}", "<svg/>"] })).parts[0]!;
  expect(readMobiFlows(part, part.readText()).slice(1).map(part.decode)).toEqual(["p{}", "<svg/>"]);
});

test("pieces that lie outside their chapter, or outside the text, are refused", () => {
  const options: KindleOptions = { version: 8, sections, flows: ["p{}"] };
  const records = kindleRecords(options);
  const at = (table: "fragments" | "skeletons" | "flows") => openMobi(kindle(options)).parts[0]!.tables[table]!;
  // An entry starts with the length of its name, then the name: where the fragment goes, or a chapter's own name.
  const second = 193 + 9;
  expect(new TextDecoder().decode(records[at("fragments") + 1]!.subarray(second - 9, second + 1))).toBe("0000000012");
  expect(() => readChapters(changed(options, at("fragments") + 1, (view) => view.setUint8(second - 9, 0x39)))).toThrow("one of its chapters is damaged");
  expect(() => readChapters(changed(options, at("skeletons") + 1, (view) => view.setUint8(193 + 14 + 1, 0x85)))).toThrow("one of its chapters is damaged");
  expect(() => readChapters(changed(options, at("flows"), (view) => view.setUint32(16, 0xffffff)))).toThrow("do not fit its text");
});

test("a contents table whose items hold each other stays finite", () => {
  const { parts } = openMobi(kindle({ text, contents: [{ label: "A", level: 1, parent: 1 }, { label: "B", level: 1, parent: 0 }, { label: "C", level: 1, parent: 2 }] }));
  expect(readMobiContents(parts[0]!.record, parts[0]!.tables.contents!).map(({ label, children }) => [label, children.length])).toEqual([["A", 0], ["B", 0], ["C", 0]]);
});

test("unpacks a font, scrambled or not", () => {
  const font = Uint8Array.from({ length: 3000 }, (_, index) => (index * 7) % 251);
  const record = (flags: number, data: Uint8Array) => {
    const key = Uint8Array.of(3, 5, 7, 11);
    const bytes = new Uint8Array(28 + data.length);
    new TextEncoder().encodeInto("FONT", bytes);
    for (const [at, value] of [[4, font.length], [8, flags], [12, 28], [16, key.length], [20, 24]] as const) new DataView(bytes.buffer).setUint32(at, value);
    bytes.set(key, 24);
    bytes.set(flags & 2 ? data.map((byte, index) => (index < 1040 ? byte ^ key[index % 4]! : byte)) : data, 28);
    return bytes;
  };
  const file = openMobi(kindle({ text, resources: [record(0, font), record(1, zlibSync(font)), record(3, zlibSync(font))] }));
  for (const index of [0, 1, 2]) expect(file.resource(index)).toEqual(font);
});

test("names Amazon as the shop that locked a file", () => {
  expect(() => openMobi(kindle({ text, encryption: 2 }))).toThrow("locked_book: amazon");
  expect(() => openMobi(kindle({ text, newer: { sections, encryption: 2 } }))).toThrow("locked_book: amazon");
});

test("a file cut anywhere is refused, or read without what is missing", () => {
  const whole = kindle({ version: 8, sections, compression: 2, about, resources: pictures, contents: [{ label: "A", target: [0, 0] }] });
  for (let size = 68; size < whole.length; size += 7) {
    const file = whole.slice(0, size);
    try {
      readText(file);
    } catch (error) {
      expect((error as Error).message).toStartWith("unreadable Kindle book: ");
    }
  }
});

test("text that asks for endless work or memory is refused", () => {
  const damaged = "unreadable Kindle book: ";
  expect(() => readText(kindleFile(kindleRecords({ text, compression: 2 }).with(1, Uint8Array.of(0x80, 0x08))))).toThrow(damaged);

  const huffman = kindleRecords({ text: "the end", compression: 17480 });
  const [codes, dictionary] = huffman.slice(-2) as [Uint8Array, Uint8Array];
  const withEntries = (entries: Uint8Array[]) => {
    const head = new Uint8Array(16 + 512);
    head.set(dictionary.subarray(0, 16));
    const view = new DataView(head.buffer);
    let at = 512;
    for (let index = 0; index < 256; index++) {
      view.setUint16(16 + index * 2, at);
      at += entries[index]!.length;
    }
    return textUnpacker(17480, (index) => (index ? Uint8Array.from([...head, ...entries.flatMap((entry) => [...entry])]) : codes), { first: 0, count: 2 });
  };
  /** Entry `255 - byte` is what `byte` stands for: here `length` times the byte below it. */
  const chain = (length: number) => withEntries(Array.from({ length: 256 }, (_, index) => {
    const byte = 255 - index;
    return byte ? Uint8Array.of(0, length, ...new Array<number>(length).fill(byte - 1)) : Uint8Array.of(0x80, 1, 65);
  }));
  // Itself inside itself, 255 levels deep, then 16 levels that double each time.
  expect(() => withEntries(Array.from({ length: 256 }, (_, index) => Uint8Array.of(0, 1, 255 - index)))(Uint8Array.of(7))).toThrow(damaged);
  expect(() => chain(1)(Uint8Array.of(255))).toThrow(damaged);
  expect(() => chain(4)(Uint8Array.of(20))).toThrow(damaged);
  expect(chain(2)(Uint8Array.of(3))).toHaveLength(8);
});

test("a table that claims more than it holds is refused", () => {
  const options: KindleOptions = { text: "a", contents: [{ label: "A", position: 0 }] };
  const contents = (file: Uint8Array) => {
    const [part] = openMobi(file).parts;
    return readMobiContents(part!.record, part!.tables.contents!);
  };
  expect(contents(kindle(options))).toHaveLength(1);
  for (const [record, at] of [[2, 24], [2, 4], [2, 196], [3, 20], [3, 24]] as const) {
    expect(() => contents(changed(options, record, (view) => view.setUint32(at, 0xfffffff0)))).toThrow("unreadable Kindle book: ");
  }
});

const chaptersOf = async (file: Uint8Array) =>
  (await describeBook({ size: file.length, read: async (offset, length) => file.slice(offset, offset + length) })).chapters;

test("lists the chapters of both forms where the reader shows them", async () => {
  const first = `<html><head></head><body> <h1>One</h1><p>${"word ".repeat(20)}</p>`;
  const second = "<p> </p><h1>Two</h1>";
  const middle = "<h2>Later</h2></body></html>";
  const older = `${first}<mbp:pagebreak/>${second}${middle}`;
  const [one, two, later] = ["<h1>One", "<h1>Two", "<h2>"].map((mark) => older.indexOf(mark)) as [number, number, number];
  const pieces = [first.length, second.length + middle.length];
  const total = pieces[0]! + pieces[1]!;
  const contents = [{ label: "Later", position: later }, { label: "One", position: one }, { label: "Two", position: two }, { label: "Beyond", position: 1_000_000 }];
  const start = older.indexOf(second);
  expect(await chaptersOf(kindle({ text: older, contents }))).toEqual([
    { title: "One", start: 0 },
    { title: "Two", start: pieces[0]! / total },
    { title: "Later", start: (pieces[0]! + later - start) / total },
  ]);

  const newer = [
    { head: "<html><body>", fragments: [], tail: "</body></html>" },
    { head: "<html><body>", fragments: ["<p> </p><h1>One</h1>", "<p>two</p>"], tail: "</body></html>" },
    { head: "<html><body>", fragments: ["<h1>Two</h1>"], tail: "</body></html>" },
  ];
  const sizes = newer.slice(1).map(({ head, fragments, tail }) => (head + fragments.join("") + tail).length);
  expect(
    await chaptersOf(kindle({ version: 8, sections: newer, contents: [{ label: "One", target: [0, 8] }, { label: "Inside", target: [1, 3] }, { label: "Two", target: [2, 0] }, { label: "Beyond", target: [9, 0] }] }))
  ).toEqual([
    { title: "One", start: 0 },
    { title: "Inside", start: (12 + 20 + 3) / (sizes[0]! + sizes[1]!) },
    { title: "Two", start: sizes[0]! / (sizes[0]! + sizes[1]!) },
  ]);
});

test("names of chapters, which this format stores as HTML, are read as text, and signs escaped twice in the chapter list too", async () => {
  const file = kindle({ text, contents: [{ label: "Q&amp;A&#160;&lt;1&gt;", position: 0 }, { label: "Summary&amp;#xA0;", position: 50 }] });
  const [part] = openMobi(file).parts;
  expect(readMobiContents(part!.record, part!.tables.contents!).map(({ label }) => label)).toEqual(["Q&A\u00a0<1>", "Summary&#xA0;"]);
  expect((await chaptersOf(file)).map(({ title }) => title)).toEqual(["Q&A <1>", "Summary"]);
});

test("a book whose table of contents is damaged has no chapters, and nothing else is lost", async () => {
  const options: KindleOptions = { text, about, contents: [{ label: "A", position: 50 }] };
  expect(await chaptersOf(kindle(options))).toHaveLength(1);
  const table = openMobi(kindle(options)).parts[0]!.tables.contents!;
  const damaged = changed(options, table, (view) => view.setUint32(0, 0));
  expect(await chaptersOf(damaged)).toEqual([]);
  expect(openMobi(damaged).info.authors).toEqual(openMobi(kindle(options)).info.authors);
});

test("a Kindle book that names another language than its words has the one of its words", async () => {
  const words = Array.from({ length: 60 }, (_, number) => `<p>${passageIn("en", number)}</p>`).join("");
  const described = async (language: string) => {
    const file = kindle({ text: `<html><body>${words}</body></html>`, compression: 2, about: [[503, "A tale"], [524, language]] });
    return (await describeBook({ size: file.length, read: async (offset, length) => file.slice(offset, offset + length) })).info.language;
  };
  expect([await described("fr"), await described("en-US")]).toEqual(["en", "en-US"]);
});
