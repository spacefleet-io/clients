/** Reading numbers from an untrusted Kindle file: nothing past its end counts as a value. */

export class DamagedMobiError extends Error {
  constructor(reason: string) {
    super(`unreadable Kindle book: ${reason}`);
    this.name = "DamagedMobiError";
  }
}

const cut = () => new DamagedMobiError("it is cut short");

export const u8 = (bytes: Uint8Array, at: number): number => {
  const value = bytes[at];
  if (value === undefined) throw cut();
  return value;
};

export const u16 = (bytes: Uint8Array, at: number): number => {
  if (!(at >= 0 && at + 2 <= bytes.length)) throw cut();
  return (bytes[at]! << 8) | bytes[at + 1]!;
};

export const u32 = (bytes: Uint8Array, at: number): number => u16(bytes, at) * 0x10000 + u16(bytes, at + 2);

/** Whether the ASCII letters of `name` stand at `at`. */
export const isNamed = (bytes: Uint8Array, name: string, at = 0): boolean => {
  for (let index = 0; index < name.length; index++) if (bytes[at + index] !== name.charCodeAt(index)) return false;
  return true;
};
