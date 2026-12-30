/**
 * Makes small Kindle files for tests, as the shop and the usual converters lay them out: the older form (6), the newer
 * one (8, also called KF8 or AZW3), or both in one file. Imports nothing, so browser tests load it too.
 */

export type KindleItem = { label: string; level?: number; parent?: number; position?: number; target?: [fragment: number, offset: number] };
/** A chapter of the newer form: its fragments belong between `head` and `tail`. */
export type KindleSection = { head: string; fragments: string[]; tail: string };
export type KindleOptions = {
  version?: 6 | 8;
  /** 1 plain, 2 PalmDOC, 17480 HUFF/CDIC. */
  compression?: 1 | 2 | 17480;
  /** The code page of the text: 65001 is UTF-8. */
  encoding?: 1252 | 65001;
  /** Other than 0: locked by the shop. */
  encryption?: number;
  title?: string;
  /** What the file says about itself, by kind: 100 author, 101 publisher, 106 date, 201 cover, 503 title, 524 language. */
  about?: [kind: number, value: string | number][];
  /** The text of the older form, or the chapters and other files (`flows`) of the newer one. */
  text?: string;
  sections?: KindleSection[];
  flows?: string[];
  /** Pictures, fonts and sounds; the text counts them from 1. */
  resources?: Uint8Array[];
  contents?: KindleItem[];
  guide?: { type: string; label: string; fragment: number }[];
  /** Puts the entries real files add after the text of each record. */
  trailing?: boolean;
  /** The same book in the newer form, in the same file. */
  newer?: KindleOptions;
};

const TEXT_RECORD = 4096;
const NONE = 0xffffffff;

const latin = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const encode = (text: string, encoding: number) => (encoding === 65001 ? new TextEncoder().encode(text) : latin(text));

const join = (...parts: (Uint8Array | number[] | string)[]): Uint8Array => {
  const all = parts.map((part) => (typeof part === "string" ? latin(part) : part));
  const joined = new Uint8Array(all.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of all) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
};
const n16 = (value: number) => [(value >>> 8) & 255, value & 255];
const n32 = (value: number) => [...n16(Math.floor(value / 0x10000)), ...n16(value)];
/** Seven bits a byte, the last one marked. */
const variable = (value: number): number[] => {
  const bytes = [(value & 127) | 128];
  for (let rest = value >>> 7; rest; rest >>>= 7) bytes.unshift(rest & 127);
  return bytes;
};
/** A block of numbers at fixed places, zero elsewhere. */
const block = (length: number, values: [at: number, bytes: number[]][]) => {
  const bytes = new Uint8Array(length);
  for (const [at, value] of values) bytes.set(value, at);
  return bytes;
};

const palmDoc = (text: Uint8Array): Uint8Array => {
  const out: number[] = [];
  const seen = new Map<number, number>();
  const plain: number[] = [];
  const flush = () => {
    while (plain.length) {
      const run = plain.splice(0, 8);
      if (run.every((byte) => byte === 0 || (byte > 8 && byte < 128))) out.push(...run);
      else out.push(run.length, ...run);
    }
  };
  for (let at = 0; at < text.length; ) {
    const key = at + 2 < text.length ? (text[at]! << 16) | (text[at + 1]! << 8) | text[at + 2]! : -1;
    const from = key < 0 ? undefined : seen.get(key);
    if (key >= 0) seen.set(key, at);
    if (from !== undefined && at - from <= 2047) {
      let length = 3;
      while (length < 10 && at + length < text.length && text[from + length] === text[at + length]) length++;
      flush();
      out.push(...n16(0x8000 | ((at - from) << 3) | (length - 3)));
      at += length;
    } else if (text[at] === 32 && text[at + 1]! >= 64 && text[at + 1]! < 128) {
      flush();
      out.push(text[at + 1]! | 128);
      at += 2;
    } else plain.push(text[at++]!);
  }
  flush();
  return Uint8Array.from(out);
};

/** Every code is one byte long and stands for that byte, but 1, which stands for "the ", itself packed. */
const huffman = {
  pack: (text: Uint8Array) => latin(Array.from(text, (byte) => String.fromCharCode(byte)).join("").replaceAll("the ", "\x01")),
  records: () => {
    const entries = Array.from({ length: 256 }, (_, index) => (index === 254 ? join(n16(4), "the ") : join(n16(0x8001), [255 - index])));
    let at = 512;
    const offsets = entries.map((entry) => n16((at += entry.length) - entry.length));
    return [
      join("HUFF", n32(24), n32(24), n32(24 + 1024), n32(0), n32(0), ...Array.from({ length: 256 }, () => n32(0xff88)), new Uint8Array(256)),
      join("CDIC", n32(16), n32(256), n32(8), ...offsets, ...entries),
    ];
  },
};

type IndexEntry = { name: string; values: { [tag: number]: number[] | undefined } };
/** A table: its description, its entries, then the labels they point at. */
const indexRecords = (tags: [tag: number, perValue: number][], entries: IndexEntry[], labels: Uint8Array): Uint8Array[] => {
  const description = join("TAGX", n32(12 + (tags.length + 1) * 4), n32(1), ...tags.map(([tag, perValue], index) => [tag, perValue, 1 << index, 0]), [0, 0, 0, 1]);
  const head = (values: [number, number][], length = 192) => block(length, [[0, [...latin("INDX")]], [4, n32(192)], ...values.map(([at, value]): [number, number[]] => [at, n32(value)])]);
  const bodies = entries.map(({ name, values }) => join(
    [name.length], name,
    [tags.reduce((bits, [tag], index) => bits | (values[tag] ? 1 << index : 0), 0)],
    ...tags.map(([tag]) => (values[tag] ?? []).flatMap(variable)),
  ));
  let at = 192;
  const offsets = bodies.map((body) => n16((at += body.length) - body.length));
  return [
    join(head([[24, 1], [28, 65001], [36, entries.length], [52, 1]]), description),
    join(head([[20, at], [24, entries.length]]), ...bodies, "IDXT", ...offsets),
    labels,
  ];
};

const labelled = (labels: string[]) => {
  const parts = labels.map((label) => {
    const bytes = new TextEncoder().encode(label);
    return join(variable(bytes.length), bytes);
  });
  let at = 0;
  return { bytes: join(...parts), offsets: parts.map((part) => (at += part.length) - part.length) };
};

const partRecords = (options: KindleOptions, resourcesFollow: boolean, newerAt: (first: number) => number | null): Uint8Array[] => {
  const { version = 6, compression = 1, encoding = 65001, encryption = 0, title = "Untitled", about = [], text = "", sections = [], flows = [], contents = [], guide = [], trailing = false } = options;
  const skeletons: IndexEntry[] = [];
  const fragments: IndexEntry[] = [];
  let whole: Uint8Array = encode(text, encoding);
  const starts: number[] = [];
  if (version === 8) {
    const pieces: Uint8Array[] = [];
    let at = 0;
    for (const { head, fragments: inside, tail } of sections) {
      const [start, end, ...bodies] = [head, tail, ...inside].map((piece) => encode(piece, encoding));
      const skeleton = start!.length + end!.length;
      skeletons.push({ name: `SKEL${String(skeletons.length).padStart(10, "0")}`, values: { 1: [bodies.length], 6: [at, skeleton] } });
      let offset = 0;
      for (const body of bodies) {
        fragments.push({ name: String(at + start!.length + offset).padStart(10, "0"), values: { 2: [0], 3: [skeletons.length - 1], 4: [fragments.length], 6: [offset, body.length] } });
        offset += body.length;
      }
      pieces.push(start!, end!, ...bodies);
      at += skeleton + offset;
    }
    starts.push(0);
    for (const flow of flows) {
      starts.push(at);
      pieces.push(encode(flow, encoding));
      at += pieces.at(-1)!.length;
    }
    starts.push(at);
    whole = join(...pieces);
  }

  const records: Uint8Array[] = [];
  const pack = { 1: (piece: Uint8Array) => piece, 2: palmDoc, 17480: huffman.pack }[compression];
  for (let at = 0; at < whole.length; at += TEXT_RECORD) {
    // One entry that says how many bytes a cut letter takes, then one with its own length.
    records.push(join(pack(whole.subarray(at, at + TEXT_RECORD)), trailing ? [0, 0x41, 0x82] : []));
  }
  const numText = records.length;
  const add = (more: Uint8Array[]) => (more.length ? records.push(...more) - more.length + 1 : NONE);
  const huff = add(compression === 17480 ? huffman.records() : []);

  const labels = labelled([...contents.map(({ label }) => label), ...guide.map(({ label }) => label)]);
  const ncx = add(contents.length === 0 ? [] : indexRecords([[1, 1], [3, 1], [4, 1], [6, 2], [21, 1]], contents.map(({ level = 0, parent, position, target }, index) => ({
    name: String(index).padStart(3, "0"),
    values: { 3: [labels.offsets[index]!], 4: [level], 1: position === undefined ? undefined : [position], 6: target, 21: parent === undefined ? undefined : [parent] },
  })), labels.bytes));
  const fragmentTable = add(fragments.length ? indexRecords([[2, 1], [3, 1], [4, 1], [6, 2]], fragments, labelled([""]).bytes) : []);
  const skeletonTable = add(skeletons.length ? indexRecords([[1, 1], [6, 2]], skeletons, new Uint8Array()) : []);
  const guideTable = add(guide.length === 0 ? [] : indexRecords([[1, 1], [6, 2]], guide.map(({ type, fragment }, index) => ({
    name: type, values: { 1: [labels.offsets[contents.length + index]!], 6: [fragment, 0] },
  })), labels.bytes));
  const flowTable = add(version === 8 ? [join("FDST", n32(12), n32(starts.length - 1), ...starts.slice(0, -1).flatMap((start, index) => [n32(start), n32(starts[index + 1]!)]))] : []);

  const said = [...about];
  const newer = newerAt(records.length + 1);
  if (newer !== null) said.push([121, newer]);
  const values = said.map(([kind, value]) => {
    const bytes = typeof value === "number" ? Uint8Array.from(n32(value)) : encode(value, encoding);
    return join(n32(kind), n32(8 + bytes.length), bytes);
  });
  const exth = values.length ? join("EXTH", n32(12 + values.reduce((size, value) => size + value.length, 0)), n32(values.length), ...values) : new Uint8Array();
  const name = encode(title, encoding);
  const length = 264;
  const header = block(16 + length, [
    [0, n16(compression)], [4, n32(whole.length)], [8, n16(numText)], [10, n16(TEXT_RECORD)], [12, n16(encryption)],
    [16, [...latin("MOBI")]], [20, n32(length)], [24, n32(2)], [28, n32(encoding)], [36, n32(version)],
    [84, n32(16 + length + exth.length)], [88, n32(name.length)], [92, n32(9)],
    [108, n32(resourcesFollow ? records.length + 1 : NONE)], [112, n32(huff)], [116, n32(huff === NONE ? 0 : 2)], [128, n32(exth.length ? 0x40 : 0)],
    [192, n32(version === 8 ? flowTable : NONE)], [196, n32(version === 8 ? starts.length - 1 : 0)], [240, n32(trailing ? 3 : 0)], [244, n32(ncx)],
    [248, n32(fragmentTable)], [252, n32(skeletonTable)], [260, n32(guideTable)],
  ]);
  return [join(header, exth, name), ...records];
};

/** A file made of these records. */
export const kindleFile = (records: readonly Uint8Array[]): Uint8Array => {
  let at = 78 + records.length * 8 + 2;
  const table = records.map((record, index) => join(n32((at += record.length) - record.length), n32(index)));
  return join(block(78, [[60, [...latin("BOOKMOBI")]], [76, n16(records.length)]]), ...table, [0, 0], ...records);
};

/** The records of the file; the first describes the book. */
export const kindleRecords = (options: KindleOptions): Uint8Array[] => {
  const resources = options.resources ?? [];
  const { newer } = options;
  // The newer form begins with its own description, after the older one, the pictures and a mark between them.
  const older = partRecords(options, true, (count) => (newer ? count + resources.length + 1 : null));
  return [...older, ...resources, ...(newer ? [latin("BOUNDARY"), ...partRecords({ version: 8, ...newer }, false, () => null)] : [])];
};

export const kindle = (options: KindleOptions): Uint8Array => kindleFile(kindleRecords(options));
