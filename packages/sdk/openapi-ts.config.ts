import { defineConfig } from "@hey-api/openapi-ts";

/**
 * SDK generation (DEV-API-02). Also used by `tests/sdk.test.ts` to prove `src/generated` is current.
 * `casing: "preserve"`: a function is named exactly like its operation; the default camelCase turns `1080p` into `1080P`.
 */
export const sdkInput = "../../apps/api/openapi.json";
export const sdkPlugins = [
  "@hey-api/typescript",
  { name: "@hey-api/client-fetch", throwOnError: false },
  { name: "@hey-api/sdk", operations: { strategy: "flat", methodName: { casing: "preserve" } } },
] as const;

export default defineConfig({
  input: sdkInput,
  output: { path: "src/generated", clean: true },
  plugins: [...sdkPlugins],
});
