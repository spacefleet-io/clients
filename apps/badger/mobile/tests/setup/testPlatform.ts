/**
 * Which device the shared library tests run as. `vitest.config.ts` runs the files in its `tv` project with
 * `BADGER_TEST_TV=1`: the same tests, with `Platform.isTV` true and the app's files where a TV keeps them. A file listed
 * there takes its `Platform` from here, so a `[badger-tv]` tag on it means the TV's own path ran.
 */
export const TEST_IS_TV = process.env.BADGER_TEST_TV === "1";

/** `ios` is an iPhone, or an Apple TV in the `tv` project; `android` is a phone, or an Android TV. */
export const testPlatform = (os: "ios" | "android") => ({ OS: os, isTV: TEST_IS_TV });
