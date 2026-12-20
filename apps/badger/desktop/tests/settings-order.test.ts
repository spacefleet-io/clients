/**
 * @req UX-SET-04[badger-desktop]
 * @why #7276: Badger's computer Settings opened on General, with Account third. Every app now follows one order
 *   (`@space/shared/settingsOrder`) and opens on Account, where the plan and the storage used are.
 */
import { describe, expect, it } from "vitest";
import { SETTINGS_ORDER } from "@space/shared/settingsOrder";
import { DEFAULT_SECTION, SETTINGS_GROUPS, SETTINGS_SECTIONS } from "../src/renderer/src/components/settings/registry";

const P = "[badger-settings-order]";

describe("Badger desktop Settings order (UX-SET-04)", () => {
  it("opens on Account", () => {
    console.info(P, "default section", DEFAULT_SECTION);
    expect(DEFAULT_SECTION).toBe("account");
  });

  it("lists the rail in the common order, Account first and About last, under its headings", () => {
    const rail = SETTINGS_GROUPS.flatMap((group) => group.sections);
    console.info(P, "rail", JSON.stringify(SETTINGS_GROUPS));
    expect(SETTINGS_GROUPS.map((group) => group.id)).toEqual(["account", "player", "library", "system"]);
    expect(rail).toEqual([
      "account",
      "security",
      "devices",
      "connectedTools",
      "profiles",
      "playback",
      "trailers",
      "downloads",
      "offlineContent",
      "transcoding",
      "metadata",
      "performance",
      "general",
      "system",
      "support",
      "about",
    ]);
    expect(rail).toEqual(SETTINGS_SECTIONS.map((section) => section.id));
    const ranks = SETTINGS_SECTIONS.map((section) => SETTINGS_ORDER.indexOf(section.category));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});
