/**
 * `base64-js`, done by the phone's native code. withNativeBase64 (native-base64.cjs) gives this module to everyone who
 * imports `base64-js` in the phone apps: React Native's WebSocket, which receives every file piece as base64 text, its
 * XMLHttpRequest and blobs, and the `buffer` package.
 */
import * as script from "base64-js";
import * as native from "react-native-quick-base64";

export const byteLength = script.byteLength;

export const fromByteArray = (bytes: Uint8Array): string => native.fromByteArray(bytes);

export const toByteArray = (text: string): Uint8Array => {
  try {
    return native.toByteArray(text);
  } catch {
    // `buffer` never refuses a text: it passes on what is left of a damaged one, which only base64-js decodes.
    return script.toByteArray(text);
  }
};

// React Native imports it as named exports, as a default export and with require().
export default { byteLength, fromByteArray, toByteArray };
