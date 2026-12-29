/**
 * @test-id SHARED-CONTENT-ID-001
 * @level unit
 * @why Importing the same file again, on any device, must land on the same library rows and the same stored file
 *      (INGS-RESUME-01). Libraries already hold these ids, so their form must never change.
 * @covers packages/shared/src/contentId.ts
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { contentPlacementId, contentShortId } from "../src/contentId";

const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");

describe("content ids", () => {
  it("builds short ids as prefix + 24 hex digits over NUL-joined parts", () => {
    expect(contentShortId("ar", "linnet park")).toBe(`ar-${sha256Hex("linnet park").slice(0, 24)}`);
    expect(contentShortId("tr", "a", 1, "b")).toBe(`tr-${sha256Hex("a\u00001\u0000b").slice(0, 24)}`);
    // The NUL separator keeps part boundaries: ("ab","c") and ("a","bc") differ.
    expect(contentShortId("x", "ab", "c")).not.toBe(contentShortId("x", "a", "bc"));
  });

  it("builds placement ids per app, account and file", () => {
    expect(contentPlacementId("parrot", "user-1", "abc")).toBe(`parrot-${sha256Hex("user-1:abc").slice(0, 32)}`);
    expect(contentPlacementId("dodo", "user-1", "abc")).toMatch(/^dodo-/);
    expect(contentPlacementId("parrot", "user-2", "abc")).not.toBe(contentPlacementId("parrot", "user-1", "abc"));
  });
});
