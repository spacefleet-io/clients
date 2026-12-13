/** The i18n key of the banner shown while the backend blocks library writes, or null when writes are open. */
export const getSystemIssueMessage = (issue: string | null) => {
  if (!issue) return null;
  switch (issue) {
    case "maintenance_window":
      return "library.writeBlocked.maintenance";
    case "schema_upgrade_required":
    case "migration_required":
      return "library.writeBlocked.migration";
    case "unsupported_app":
      return "library.writeBlocked.unsupportedApp";
    default:
      return "library.writeBlocked.other";
  }
};
