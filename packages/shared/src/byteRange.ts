/**
 * The byte range a `Range:` header asks of a file of `size` bytes, as inclusive `[start, end]`; the whole file when
 * there is no header. Null when the range cannot be served (416).
 */
export const parseByteRange = (header: string | null, size: number): { start: number; end: number } | null => {
  if (size <= 0) return null;
  if (!header) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (start >= size || end < start) return null;
  return { start, end };
};
