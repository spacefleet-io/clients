/**
 * The ellipsis rule (UX-I18N-16) holds in every language: app copy writes "…" (U+2026), never three dots.
 * (French spacing before `: ; ? !` is no rule any more: UX-I18N-15 and WEB-LANG-04 were retired on 2026-12-18.)
 */

/** Three ASCII dots in a row, where app copy should have the ellipsis character "…" (U+2026). */
export const THREE_DOTS = /\.\.\./;

/** `key.path: text` for each string in a (nested) strings object that writes three dots instead of "…"; URLs are not checked. */
export const ellipsisProblems = (strings: unknown, prefix = ""): string[] => {
  if (typeof strings === "string") {
    return THREE_DOTS.test(strings.replace(/\w+:\/\/\S+/g, "")) ? [`${prefix}: ${strings}`] : [];
  }
  if (strings === null || typeof strings !== "object") return [];
  return Object.entries(strings).flatMap(([key, value]) => ellipsisProblems(value, prefix ? `${prefix}.${key}` : key));
};
