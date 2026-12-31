import { install } from "react-native-quick-crypto";

/**
 * Installs WebCrypto for the shared code and keeps the app's own `Buffer`: the crypto package also puts its own in
 * place, whose base64 decoding runs byte by byte in JavaScript and freezes the app for seconds on a large library.
 */
export const installPhoneCrypto = (): void => {
  const appBuffer = globalThis.Buffer;
  install();
  globalThis.Buffer = appBuffer;
};
