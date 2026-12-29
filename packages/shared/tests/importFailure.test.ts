/**
 * @test-id SHARED-IMPORT-FAILURE-001
 * @level unit
 * @req UX-JOBS-03[parrot]
 * @why UX-JOBS-03: a file left out of an import says why in plain words, on the computer and on the phone, never the
 *   raw error or a path.
 */
import { describe, expect, it } from "vitest";
import { importFailureReason, type ImportFailureReason } from "../src/importFailure";

describe("importFailureReason", () => {
  it("sorts the importer's raw errors into the reasons the card names", () => {
    const cases: Record<string, ImportFailureReason> = {
      "ENOENT: no such file or directory, open '/x/a.m4a'": "missing",
      "ENOTDIR: not a directory, open '/x/a.m4a'": "missing",
      "not an audio file": "unsupported",
      "not a book file Dodo imports: /x/notes.txt": "unsupported",
      "EACCES: permission denied, open '/x/a.m4a'": "unreadable",
      "EISDIR: illegal operation on a directory, read": "unreadable",
      file_unreadable: "unreadable",
      short_read: "unreadable",
      "Permission Denial: reading com.android.providers.media": "unreadable",
      "fetch failed": "network",
      "connect ECONNREFUSED 127.0.0.1:443": "network",
      "upload failed: HTTP 503": "network",
      "version_conflict": "conflict",
      "something odd": "other",
    };
    const got = Object.fromEntries(Object.keys(cases).map((error) => [error, importFailureReason(error)]));
    console.info("[import-failure]", "reasons", got);
    expect(got).toEqual(cases);
  });
});
