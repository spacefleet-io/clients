// REL-MAC-02, REL-TEST-71: notarizes and staples the dmg a macOS package run only signed (SF_MAC_NOTARIZE_DMG_LATER=1),
// after that run has released MAC_BUILD_LOCK, and records the stapled dmg's sha256 in its package report:
//   bun packages/desktop-platform-macos/packaging/notarize-dmg.mjs <dist/package-report-macos-<arch>.json>
// The release workflows run one per arch at once. The notary credentials are the APPLE_* variables (resolveMacSigning);
// the API key goes to a temporary file, removed however this ends: the Mac keeps no credentials.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runMacTool } from "./mac-after-pack-lib.mjs";
import { notarizeReportedDmgs, resolveMacSigning } from "./mac-signing-lib.mjs";

const reportPath = process.argv[2];
if (!reportPath) throw new Error("usage: notarize-dmg.mjs <dist/package-report-macos-<arch>.json>");
const signing = resolveMacSigning(process.env);
if (!signing.configured) throw new Error("notarize-dmg.mjs needs the APPLE_* signing variables (REL-MAC-02)");
const dir = mkdtempSync(join(tmpdir(), "sf-notarize-dmg-"));
try {
  const key = join(dir, `AuthKey_${signing.notaryKeyId}.p8`);
  writeFileSync(key, Buffer.from(signing.notaryKeyP8Base64, "base64"), { mode: 0o600 });
  await notarizeReportedDmgs(reportPath, { key, keyId: signing.notaryKeyId, issuer: signing.notaryIssuerId }, runMacTool);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
