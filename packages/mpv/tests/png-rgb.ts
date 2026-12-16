// Decodes mpv's window screenshots (`screenshot-to-file … window`, PNG) to rgb24 in-process, for the real-mpv OSC
// suites. They used to pipe the PNG through `ffmpeg -f rawvideo -pix_fmt rgb24 -`, but the shipped media-deps
// ffmpeg (the one those suites run with) has no rawvideo encoder: the pipe returned 0 bytes and every pixel
// read came back empty ("expected 0 to be greater than …").
import { existsSync, readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

export type Rgb24 = { w: number; h: number; data: Buffer };

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const IEND = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

/** Reads `file` once mpv has finished writing it (it ends with the IEND chunk), polling up to `ms`. */
export async function readCompletePng(file: string, ms = 5_000): Promise<Buffer> {
  const deadline = Date.now() + ms;
  let last = Buffer.alloc(0);
  while (Date.now() < deadline) {
    if (existsSync(file)) {
      last = readFileSync(file);
      if (last.length >= IEND.length && last.subarray(last.length - IEND.length).equals(IEND)) return last;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 50);
    await promise;
  }
  throw new Error(`[png-rgb] ${file}: never complete after ${ms} ms (exists=${existsSync(file)} bytes=${last.length})`);
}

/** 8-bit RGB or RGBA, non-interlaced PNG (what mpv writes) to rgb24; anything else throws with what it found. */
export function decodePngRgb(png: Buffer, label = "png"): Rgb24 {
  if (png.length < 8 || !png.subarray(0, 8).equals(SIGNATURE)) throw new Error(`[png-rgb] ${label}: not a PNG (${png.length} bytes)`);
  let w = 0;
  let h = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  for (let p = 8; p + 8 <= png.length; ) {
    const len = png.readUInt32BE(p);
    const type = png.toString("latin1", p + 4, p + 8);
    const body = png.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      const [depth, colour, , , interlace] = [body[8], body[9], body[10], body[11], body[12]];
      channels = colour === 2 ? 3 : colour === 6 ? 4 : 0;
      if (depth !== 8 || channels === 0 || interlace !== 0) {
        throw new Error(`[png-rgb] ${label}: unsupported PNG depth=${depth} colour=${colour} interlace=${interlace}`);
      }
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  if (w === 0 || h === 0 || idat.length === 0) throw new Error(`[png-rgb] ${label}: no IHDR/IDAT (w=${w} h=${h} idat=${idat.length})`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  if (raw.length < h * (stride + 1)) throw new Error(`[png-rgb] ${label}: ${raw.length} inflated bytes, need ${h * (stride + 1)} for ${w}x${h}x${channels}`);
  const data = Buffer.alloc(w * h * 3);
  let prev = Buffer.alloc(stride);
  let cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const at = y * (stride + 1);
    const filter = raw[at]!;
    for (let i = 0; i < stride; i++) {
      const x = raw[at + 1 + i]!;
      const a = i >= channels ? cur[i - channels]! : 0;
      const b = prev[i]!;
      const c = i >= channels ? prev[i - channels]! : 0;
      let v: number;
      if (filter === 0) v = x;
      else if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else throw new Error(`[png-rgb] ${label}: bad filter ${filter} on row ${y}`);
      cur[i] = v & 0xff;
    }
    for (let px = 0; px < w; px++) {
      data[(y * w + px) * 3] = cur[px * channels]!;
      data[(y * w + px) * 3 + 1] = cur[px * channels + 1]!;
      data[(y * w + px) * 3 + 2] = cur[px * channels + 2]!;
    }
    [prev, cur] = [cur, prev];
  }
  return { w, h, data };
}
