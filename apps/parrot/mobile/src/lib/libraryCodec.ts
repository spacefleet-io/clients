import type { LaterDeflateCodec } from "@space/library-db-definition/payloadCompression";
import { fflateCodec } from "@space/mobile-shell/libraryOps";
import { nativeDeflateCodec } from "@space/mobile-upload/deflate";
import { isAppleTv } from "./appleTv";

/** What compresses and opens the library (LIB-FMT-07): native code, or JavaScript on the Apple TV, which links no `@space/mobile-upload`. */
export const libraryCodec: LaterDeflateCodec = isAppleTv() ? fflateCodec : nativeDeflateCodec;
