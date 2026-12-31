// React Native hands every binary WebSocket message to JavaScript as base64 text and decodes it with `base64-js`, in the
// script: about 0.1 s for each 1 MB piece of a file, during which the app answers no touch. The `buffer` package uses it too,
// and adds a slow copy of its own when it decodes. This swaps both for the modules below when Metro resolves them, so no
// patch to React Native or to `buffer` has to survive an upgrade.
const path = require("path");

const BASE64 = path.join(__dirname, "src/nativeBase64.ts");
const BUFFER = path.join(__dirname, "src/nativeBuffer.ts");
const SCRIPT = require.resolve("base64-js");

/** Wraps a Metro `resolveRequest`: `base64-js` is the native module everywhere, except inside that module, and so is `buffer`. */
const withNativeBase64 = (resolveRequest) => (context, moduleName, platform) => {
  if (moduleName === "base64-js") return { type: "sourceFile", filePath: context.originModulePath === BASE64 ? SCRIPT : BASE64 };
  if (moduleName === "buffer") return { type: "sourceFile", filePath: BUFFER };
  return resolveRequest(context, moduleName, platform);
};

module.exports = { withNativeBase64 };
