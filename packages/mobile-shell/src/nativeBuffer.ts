/**
 * The `buffer` package with `Buffer.from(text, "base64")` done by the phone's native code. `buffer` decodes such a text
 * twice, once only to learn its length, and copies the result byte by byte in the script: a library file of some
 * megabytes held the app for as many tenths of a second. withNativeBase64 (native-base64.cjs) gives this module to everyone who
 * imports `buffer` in the phone apps.
 */
// With the slash it is the package itself: only the bare name is swapped.
import * as script from "buffer/";
import * as native from "react-native-quick-base64";

const scriptFrom = script.Buffer.from as (...args: unknown[]) => script.Buffer;

script.Buffer.from = ((value: unknown, encoding?: unknown, length?: unknown) => {
  if (typeof value === "string" && encoding === "base64") {
    try {
      const bytes = native.toByteArray(value);
      return scriptFrom(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } catch {
      // No padding, line breaks or damage: `buffer` never refuses a text and decodes what is left of it.
    }
  }
  return scriptFrom(value, encoding, length);
}) as typeof script.Buffer.from;

export * from "buffer/";
export default script;
