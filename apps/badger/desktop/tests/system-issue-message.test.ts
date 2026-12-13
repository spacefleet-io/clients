import { describe, expect, it } from "vitest";
import { getSystemIssueMessage } from "../src/renderer/src/lib/systemIssueMessage";

describe("system issue message", () => {
  it("[@bugfix][@regression-proof] maps known contract issues to the banner's text keys", () => {
    expect(getSystemIssueMessage("maintenance_window")).toBe("library.writeBlocked.maintenance");
    expect(getSystemIssueMessage("schema_upgrade_required")).toBe("library.writeBlocked.migration");
    expect(getSystemIssueMessage("migration_required")).toBe("library.writeBlocked.migration");
    expect(getSystemIssueMessage("unsupported_app")).toBe("library.writeBlocked.unsupportedApp");
    expect(getSystemIssueMessage(null)).toBeNull();
  });

  it("[@bugfix][@regression-proof] falls back to a safe generic message for unknown issues", () => {
    expect(getSystemIssueMessage("unknown_reason")).toBe("library.writeBlocked.other");
  });
});
