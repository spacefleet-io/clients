// @req UX-SET-04
import { describe, expect, it } from "vitest";
import { SETTINGS_OPENS_ON, SETTINGS_ORDER, orderSettings, settingsCategoryRank, type SettingsCategory } from "../src/settingsOrder";

describe("UX-SET-04 common settings order", () => {
  it("lists Account first, Advanced just before About, About last", () => {
    console.info("[settings-order] order", SETTINGS_ORDER.join(" > "));
    expect(SETTINGS_ORDER).toEqual([
      "account",
      "profiles",
      "playback",
      "downloads",
      "library",
      "language",
      "privacy",
      "help",
      "advanced",
      "about",
    ]);
    expect(SETTINGS_OPENS_ON).toBe("account");
    expect(settingsCategoryRank("account")).toBe(0);
    expect(settingsCategoryRank("about")).toBe(SETTINGS_ORDER.length - 1);
  });

  it("orders an app's sections by category, keeping the app's order inside one category", () => {
    const sections: Array<{ id: string; category: SettingsCategory }> = [
      { id: "general", category: "language" },
      { id: "about", category: "about" },
      { id: "account", category: "account" },
      { id: "security", category: "account" },
      { id: "profiles", category: "profiles" },
      { id: "errors", category: "privacy" },
      { id: "devices", category: "account" },
    ];
    const ordered = orderSettings(sections, (s) => s.category).map((s) => s.id);
    console.info("[settings-order] ordered", ordered.join(","));
    expect(ordered).toEqual(["account", "security", "devices", "profiles", "general", "errors", "about"]);
    expect(sections[0].id).toBe("general");
  });
});
