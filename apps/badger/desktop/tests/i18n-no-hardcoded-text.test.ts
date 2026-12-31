/**
 * @test-id DESKTOP-I18N-NO-HARDCODED-TEXT-001
 * @level unit
 * @regression-proof
 *
 * UX-I18N-02: every word Badger desktop shows goes through the translation files, in English, French, Dutch, German and
 * Spanish alike. The renderer (`src/renderer/src`) and the shared desktop shell it draws (`packages/desktop-shell/src`)
 * are read as source text and checked for:
 * - JSX text, text props (title, label, placeholder, aria-label, alt, …) and multi-word string literals written in
 *   the source instead of a `t()` key (log lines, errors that are only logged, class lists and matching patterns aside);
 * - `t("key")` calls whose key is missing from en.json, and `t()` calls that carry an English default;
 * - Dutch, German and Spanish (and French) values left identical to English, apart from brands, units and words that
 *   language really uses;
 * - the desktop shell's own five-language string tables (updater, tour, pairing, storage card, menu, …), held to the
 *   same rule.
 * Chris 2026-12-12 (chat, jobs panel): "make sure all text in all apps is translated".
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CLIENT_UI_LANGUAGES } from "@space/shared";
import { describe, expect, it } from "vitest";

import { accountStorageCardStrings } from "../../../../packages/desktop-shell/src/components/account-storage-card-strings";
import { desktopFeedbackStrings } from "../../../../packages/desktop-shell/src/components/desktop-feedback-strings";
import { libraryKeyStepStrings } from "../../../../packages/desktop-shell/src/components/library-key-step-strings";
import { pairDeviceStrings } from "../../../../packages/desktop-shell/src/components/pair-device-strings";
import { pairWithPhoneStrings } from "../../../../packages/desktop-shell/src/components/pair-with-phone-strings";
import { passwordResetStrings } from "../../../../packages/desktop-shell/src/components/password-reset-strings";
import { sameDeviceSignInStrings } from "../../../../packages/desktop-shell/src/components/same-device-sign-in-strings";
import { MAIN_SHELL_STRINGS } from "../../../../packages/desktop-shell/src/main-shell/menu";
import { desktopTourStrings } from "../../../../packages/desktop-shell/src/tour/strings";
import { updateSectionStrings } from "../../../../packages/desktop-shell/src/updater/strings";
import { withSharedTexts } from "../src/renderer/src/i18n";

const LOG = "[i18n-no-hardcoded-text]";
const CODES = CLIENT_UI_LANGUAGES.map((language) => language.code);
const OTHER_CODES = CODES.filter((code) => code !== "en");

const RENDERER = resolve(import.meta.dirname, "../src/renderer/src");
const SHELL = resolve(import.meta.dirname, "../../../../packages/desktop-shell/src");
const REPO = resolve(import.meta.dirname, "../../../..");

type Tree = { [key: string]: string | Tree };
const flatten = (tree: Tree, prefix = ""): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") out[`${prefix}${key}`] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
};
const locales = Object.fromEntries(
  CODES.map((code) => [code, flatten(JSON.parse(readFileSync(join(RENDERER, `i18n/${code}.json`), "utf8")) as Tree)])
) as Record<string, Record<string, string>>;

// ---------------------------------------------------------------------------------------------------------------------
// The source scanner
// ---------------------------------------------------------------------------------------------------------------------

/** Comments blanked out (newlines kept, so line numbers still match the file). */
const stripComments = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

const CLASS_TOKEN =
  /^(?:[!-]?[a-z0-9]+(?:[-:/.[\]#%_(),'&>=]|\d)[\w\-:/.[\]#%_(),'&>=]*|flex|grid|border|rounded|relative|absolute|fixed|sticky|truncate|uppercase|lowercase|capitalize|italic|underline|transition|group|peer|hidden|block|inline|contents|outline|shadow|ring|shrink|grow|invisible|visible|static|isolate|antialiased|container|prose|sr-only|space-tile|top|left|right|bottom|center|auto|none)$/;
/** A Tailwind class list (template holes dropped, so `px-2 ${active ? "a" : "b"}` still counts). */
const isClassList = (s: string) => {
  const tokens = s.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, " ").trim().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((tok) => CLASS_TOKEN.test(tok));
};
/** CSS values, permission lists and similar machine text that happens to hold words. */
const isMachineText = (s: string) =>
  /^(?:hsla?|rgba?|min|max|calc|clamp|var|linear-gradient|radial-gradient)\(|\bhsla?\(var\(--|\b\d+px\b.*\b\d+px\b|^[\w-]+(?:;\s*[\w-]+)+;?$/.test(s.trim());

/** Callees whose string arguments are never shown: logs, thrown errors only logged, patterns, DOM queries, IPC. */
const DEV_CALLEE =
  /(?:^|\.)(?:log|info|warn|error|debug|trace|fatal|Log|logger|console|Error|TypeError|RangeError|includes|startsWith|endsWith|test|match|matchMedia|breadcrumb|addBreadcrumb|captureMessage|captureException|reportError|invariant|assert|querySelector|querySelectorAll|closest|setAttribute|step|mark|measure|push|span|super|giveUp|fail|logFailedRead|warnOnce|resolveReloadExit|logFn|replaceDeps|write|setHeader|leaveFallback|logCallFailure|formatTranscodeDefaultLog|formatUploadsDefaultLog|cn|clsx|cva|twMerge)$/i;

/** The call (or bracket) a string literal at `index` sits in, found by walking back over balanced brackets. */
const calleeOf = (text: string, index: number): string => {
  let depth = 0;
  for (let i = index - 1; i >= 0 && i > index - 4000; i--) {
    const c = text[i];
    if (c === ")" || c === "]" || c === "}") depth++;
    else if (c === "(" || c === "[" || c === "{") {
      if (depth === 0) {
        if (c !== "(") return c;
        const m = /([\w$.]+?)(?:\?\.)?\s*$/.exec(text.slice(Math.max(0, i - 80), i));
        return m ? m[1]! : "(";
      }
      depth--;
    }
  }
  return "";
};

type Finding = { file: string; line: number; kind: "jsx" | "prop" | "literal"; text: string };

/** Every piece of English-looking text written straight into `source` (already comment-free). */
export const literalTexts = (file: string, source: string): Finding[] => {
  const found: Finding[] = [];
  const lineOf = (index: number) => source.slice(0, index).split("\n").length;
  if (file.endsWith(".tsx")) {
    for (const m of source.matchAll(/<\/?[A-Za-z][^<>]*?(?<!=)>([^<>{}]*)(?=[<{])/g)) {
      const between = m[1]!;
      if (/[;=&|()"]/.test(between) || /^\s*[:,?]/.test(between)) continue;
      if (/[A-Za-zÀ-ÿ]{2,}/.test(between)) found.push({ file, line: lineOf(m.index!), kind: "jsx", text: between.trim() });
    }
    for (const m of source.matchAll(
      /\b(?:title|label|placeholder|aria-label|aria-description|alt|description|heading|eyebrow|tooltip|message)=(?:"([^"]*)"|\{\s*["'`]([^"'`]*)["'`]\s*\})/g
    )) {
      const value = m[1] ?? m[2] ?? "";
      if (/[A-Za-zÀ-ÿ]{2,}/.test(value)) found.push({ file, line: lineOf(m.index!), kind: "prop", text: value });
    }
  }
  for (const m of source.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const before = source.slice(source.lastIndexOf("\n", m.index!) + 1, m.index!);
    if (/^\s*import\b|^\s*export\s.*\bfrom\s*$|className=(\{cn\()?$|console\.\w+\(/.test(before)) continue;
    // A text prop's own value is already reported by the prop check above.
    if (/\b(?:title|label|placeholder|aria-label|aria-description|alt|description|heading|eyebrow|tooltip|message)=\{?\s*$/.test(before)) continue;
    const body = m[2]!;
    const words = body.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, " ");
    if (!/[A-Za-zÀ-ÿ]{2,}[,.:;!?]?\s+[A-Za-zÀ-ÿ]{2,}/.test(words)) continue;
    if (isClassList(body) || isMachineText(body)) continue;
    if (DEV_CALLEE.test(calleeOf(source, m.index!))) continue;
    found.push({ file, line: lineOf(m.index!), kind: "literal", text: m[0].slice(0, 160) });
  }
  return found;
};

/**
 * Text that stays as written, by file (relative to the repo) and line range, with the reason. Each entry is a reviewed
 * exception: logs and diagnostics nobody reads in the UI, matching patterns, brands, shell commands.
 */
const ALLOWED: Array<{ file: string; lines?: [number, number]; why: string }> = [
  // --- the shared shell's string tables and export registries: tables are checked below, registries are code ---
  { file: "packages/desktop-shell/src/updater/strings.ts", why: "five-language string table, checked below" },
  { file: "packages/desktop-shell/src/tour/strings.ts", why: "five-language string table, checked below" },
  { file: "packages/desktop-shell/src/main-shell/menu.ts", why: "five-language string table, checked below" },
  { file: "packages/desktop-shell/src/components/account-storage-card-strings.ts", why: "string table, checked below" },
  { file: "packages/desktop-shell/src/components/desktop-feedback-strings.ts", why: "string table, checked below" },
  { file: "packages/desktop-shell/src/components/library-key-step-strings.ts", why: "string table, checked below" },
  { file: "packages/desktop-shell/src/components/pair-device-strings.ts", why: "string table, checked below" },
  { file: "packages/desktop-shell/src/components/pair-with-phone-strings.ts", why: "string table, checked below" },
  { file: "packages/desktop-shell/src/components/password-reset-strings.ts", why: "string table, checked below" },
  { file: "packages/desktop-shell/src/components/same-device-sign-in-strings.ts", why: "string table, checked below" },
  { file: "packages/desktop-shell/src/components.ts", why: "export registry descriptions for developers" },
  { file: "packages/desktop-shell/src/pages.ts", why: "export registry descriptions for developers" },
  { file: "packages/desktop-shell/src/guards.ts", why: "export registry descriptions for developers" },
  // --- main-process side of the shell: shell commands, D-Bus, portal and diagnostics, never drawn as UI text ---
  { file: "packages/desktop-shell/src/updater/systemPackage.ts", why: "package-manager commands and their diagnostics" },
  { file: "packages/desktop-shell/src/updater/dbus.ts", why: "D-Bus calls and diagnostics" },
  { file: "packages/desktop-shell/src/updater/flatpakPortal.ts", why: "portal calls and diagnostics" },
  { file: "packages/desktop-shell/src/updater/useUpdater.ts", why: "error context names handed to the app's logger" },
  { file: "packages/desktop-shell/src/platform.ts", why: "\"SpaceFleet Desktop\": brand" },
  { file: "packages/desktop-shell/src/window-drop/index.tsx", lines: [170, 350], why: "drop-zone debug reasons, logged only" },
  // --- renderer: logs, diagnostics, error text that is only logged ---
  { file: "apps/badger/desktop/src/renderer/src/components/FileIngestionDialog.tsx", lines: [542, 570], why: "candidateDebug reasons, logged only" },
  { file: "apps/badger/desktop/src/renderer/src/components/fileIngestionEditionGuess.ts", lines: [15, 34], why: "cut names read from a file's own name or container title; they become the edition's stored name, which the user can rename" },
  { file: "apps/badger/desktop/src/renderer/src/components/fileIngestionTracks.ts", lines: [55, 66], why: "words a file's own track names use, matched not shown" },
  { file: "apps/badger/desktop/src/renderer/src/lib/actionableErrors.ts", why: "an error pattern matched, not shown" },
  { file: "apps/badger/desktop/src/renderer/src/lib/ffmpegCapabilities.ts", why: "\"Quick Sync\": Intel product name" },
  { file: "apps/badger/desktop/src/renderer/src/components/settings/sections/PerformanceSection.tsx", lines: [68, 68], why: "\"Quick Sync\": Intel product name" },
  { file: "apps/badger/desktop/src/renderer/src/lib/unpaidAccess.ts", why: "a translation-key template, not text" },
  { file: "apps/badger/desktop/src/renderer/src/lib/skipMarkerBackfill.ts", why: "backfill diagnostics, logged only" },
  { file: "apps/badger/desktop/src/renderer/src/lib/mpvMetadataBackoff.ts", why: "player diagnostics, logged only" },
  // Owned by the open jobs-panel PR (branch fix/jobs-sidebar-grouping), which rewrites these lines.
  { file: "apps/badger/desktop/src/renderer/src/components/TopNavJobsSidebarContent.tsx", why: "rewritten by fix/jobs-sidebar-grouping" },
];

const isAllowed = (finding: Finding) =>
  ALLOWED.some(
    (rule) =>
      (finding.file === rule.file || finding.file.startsWith(`${rule.file}/`)) &&
      (!rule.lines || (finding.line >= rule.lines[0] && finding.line <= rule.lines[1]))
  );

const sourceFiles = (root: string) =>
  (readdirSync(root, { recursive: true }) as string[])
    .filter((name) => /\.tsx?$/.test(name) && !/\.d\.ts$|\.test\.|__tests__|\.stories\.|(^|\/)i18n\//.test(name))
    .map((name) => join(root, name));

const scanAll = () => {
  const files = [...sourceFiles(RENDERER), ...sourceFiles(SHELL)];
  const findings = files.flatMap((path) => literalTexts(relative(REPO, path), stripComments(readFileSync(path, "utf8"))));
  return { files, findings };
};

// ---------------------------------------------------------------------------------------------------------------------
// Values identical to English
// ---------------------------------------------------------------------------------------------------------------------

/** Values that read the same in every language: brands, units, formats, codes. */
const SAME_EVERYWHERE = new Set([
  "Badger", "Parrot", "SpaceFleet", "Kodi", "Jellyfin", "HEVC", "H.264", "MP4", "MKV", "API", "OK", "TV", "QR code", "Starter",
  "Standard", "Scale", "DELETE", "api.spacefleet.io", "FFmpeg", "FFprobe", "mpv", "URL", "ID", "Email", "4K", "Blu-ray", "Mono",
]);
/**
 * Words each language really uses as they are in English. French keeps "playlist" (Le Robert has it, and the phone and
 * web apps say it too); Dutch says "Home", "Cast" and "Crew" on every streaming service.
 */
const LOANWORDS: Record<string, Set<string>> = {
  fr: new Set(["Audio", "audio", "version", "versions", "Volume", "Genre", "Genres", "Source", "Total", "Diagnostics", "Email", "Original", "Code", "Format", "Date", "Image", "Images", "Max", "Min", "Contact", "Message", "Description", "Animation", "Action", "Auto", "Version", "Playlist", "Playlists", "minute", "minutes", "extraction", "extractions", "question", "questions"]),
  nl: new Set(["App", "Account", "Privacy", "Trailer", "Trailers", "Posters", "Poster", "Details", "Offline", "Online", "item", "items", "Specials", "Special", "Label", "Intro", "Downloads", "Download", "Metadata", "Computer", "Later", "Video", "Code", "code", "Genre", "Genres", "Audio", "audio", "Volume", "Auto", "Status", "Format", "Server", "Player", "Playlist", "Playlists", "Film", "Films", "Drama", "Thriller", "Horror", "Western", "Fantasy", "Romance", "Info", "Media", "Upload", "Uploads", "Cache", "Stream", "Enter", "Home", "Cast", "Crew", "Stereo"]),
  de: new Set(["App", "Playlist", "Playlists", "Special", "Specials", "Name", "Details", "Trailer", "Offline", "Online", "Poster", "Intro", "Original", "Player", "System", "Downloads", "Download", "Genre", "Genres", "Computer", "Video", "Audio", "Auto", "Status", "Format", "Server", "Code", "Drama", "Thriller", "Horror", "Western", "Fantasy", "Romance", "Info", "Upload", "Uploads", "Cache", "Stream", "Film", "Account", "Version", "Enter", "Stereo"]),
  es: new Set(["App", "No", "Director", "Audio", "audio", "Intro", "Original", "Error", "General", "Video", "Total", "Auto", "Drama", "Thriller", "Western", "Romance", "Info", "Normal", "Final"]),
};
/** A value that is only placeholders, numbers, units, links and punctuation reads the same everywhere. */
const isFormatOnly = (value: string) =>
  /^(?:https?:\/\/|\/)\S*$/.test(value) ||
  !/[A-Za-zÀ-ÿ]{2,}/.test(value.replace(/\{\{[^}]*\}\}|\{\w+\}/g, " ").replace(/\b(?:min|s|h|ms|px|MB|MiB|GB|GiB|TB|KB|kbps|Mbps|fps|MiB\/s|x|p|Hz|kHz)\b/g, ""));
/** Whether `value` in `code` may equal the English. */
const sameAsEnglishAllowed = (code: string, value: string) => {
  const trimmed = value.trim();
  if (isFormatOnly(trimmed) || SAME_EVERYWHERE.has(trimmed) || LOANWORDS[code]?.has(trimmed)) return true;
  // A value made only of brands, units and loanwords ("Badger HEVC", "Audio / Video").
  const words = trimmed.replace(/\{\{[^}]*\}\}|\{\w+\}/g, " ").split(/[\s/·,:()[\]+-]+/).filter((w) => /[A-Za-zÀ-ÿ]{2,}/.test(w));
  return words.length > 0 && words.every((w) => SAME_EVERYWHERE.has(w) || LOANWORDS[code]?.has(w) || /^[A-Z0-9.]{2,}$/.test(w));
};

/** Plain strings of a five-language table, read from any value (functions are called with sample arguments). */
const tableValues = (entry: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(entry).map(([key, value]) => [
      key,
      typeof value === "function" ? String((value as (...args: unknown[]) => unknown)("§", 7)) : String(value),
    ])
  );

const SHELL_TABLES: Record<string, Record<string, Record<string, unknown>>> = {
  updateSectionStrings,
  desktopTourStrings,
  accountStorageCardStrings,
  desktopFeedbackStrings,
  libraryKeyStepStrings,
  pairDeviceStrings,
  pairWithPhoneStrings,
  passwordResetStrings,
  sameDeviceSignInStrings,
  MAIN_SHELL_STRINGS,
};

// ---------------------------------------------------------------------------------------------------------------------

describe("Badger desktop has no untranslated text", () => {
  /** @req UX-I18N-02[badger-desktop] */
  it("the scanner itself finds JSX text, text props and word literals, and skips logs, classes and patterns", () => {
    const fixture = [
      `const a = <p>Hello there</p>;`,
      `const b = <input placeholder="Search files" />;`,
      `const c = setError("Could not load the library.");`,
      `log.warn("load failed for the library");`,
      `const d = <div className="flex items-center gap-2 px-3 py-1">{t("ok")}</div>;`,
      `const e = cn("rounded-md border", active ? "bg-muted text-foreground" : "");`,
      `const f = /^(?:forced|signs and songs)$/i.test(name);`,
      `throw new Error("runtime not ready yet");`,
      `const g = <span title={t("library.title")}>{t("library.title")}</span>;`,
      `const h = \`px-2 \${open ? "rotate-180" : "rotate-0"} transition-transform\`;`,
    ].join("\n");
    const findings = literalTexts("fixture.tsx", fixture).map((f) => `${f.line}:${f.kind}`);
    console.info(`${LOG} self-check findings=${JSON.stringify(findings)}`);
    expect(findings).toEqual(["1:jsx", "2:prop", "3:literal"]);
  });

  /** @req UX-I18N-02[badger-desktop] */
  it("writes no JSX text, text prop or word literal straight into the renderer or the desktop shell", () => {
    const { files, findings } = scanAll();
    const allowed = findings.filter(isAllowed);
    const offenders = findings.filter((f) => !isAllowed(f)).map((f) => `${f.file}:${f.line} ${f.kind} ${f.text}`);
    console.info(`${LOG} scanned files=${files.length} findings=${findings.length} allowed=${allowed.length} offenders=${offenders.length}`);
    console.info(`${LOG} offenders=${JSON.stringify(offenders, null, 1)}`);
    expect(offenders).toEqual([]);
  });

  /** @req UX-I18N-02[badger-desktop] */
  it("every reviewed exception still matches something, so the list cannot rot", () => {
    const { findings } = scanAll();
    const tableFiles = new Set(ALLOWED.filter((rule) => rule.why.includes("table")).map((rule) => rule.file));
    const unused = ALLOWED.filter((rule) => !tableFiles.has(rule.file) && !findings.some((f) => isAllowed(f) && (f.file === rule.file || f.file.startsWith(`${rule.file}/`)) && (!rule.lines || (f.line >= rule.lines[0] && f.line <= rule.lines[1]))));
    console.info(`${LOG} unused exceptions=${JSON.stringify(unused.map((rule) => rule.file))}`);
    expect(unused.map((rule) => rule.file)).toEqual([]);
  });

  /** @req UX-I18N-02[badger-desktop] */
  it("every t() key the renderer asks for, or hands a screen to translate, exists in English, and no t() call carries an English default", () => {
    // The keys the app merges in from shared packages (sign-in errors, profiles, title language, notices, …) count too.
    const tree = withSharedTexts(JSON.parse(readFileSync(join(RENDERER, "i18n/en.json"), "utf8")), "en") as Tree;
    const keys = new Set(Object.keys(flatten(tree)));
    // A key kept in a constant or returned by a helper ("library.loadError.offline") is translated later by t(value).
    const keyShaped = new RegExp(`(?<![\\w.])["'\`]((?:${Object.keys(tree).join("|")})(?:\\.[A-Za-z][\\w-]*){2,})["'\`]`, "g");
    const hasKey = (key: string) =>
      keys.has(key) || keys.has(`${key}_one`) || keys.has(`${key}_other`) || [...keys].some((k) => k.startsWith(`${key}.`));
    const missing: string[] = [];
    const defaults: string[] = [];
    for (const path of sourceFiles(RENDERER)) {
      const source = stripComments(readFileSync(path, "utf8"));
      const file = relative(REPO, path);
      const owned = ALLOWED.some((rule) => rule.file === file && rule.why.includes("fix/jobs-sidebar-grouping"));
      for (const m of source.matchAll(/(?<![\w.])(?:t|i18n\.t)\(\s*["']([A-Za-z][\w.-]*)["']/g)) {
        if (!m[1]!.includes(".")) continue;
        if (!hasKey(m[1]!)) missing.push(`${file}:${source.slice(0, m.index).split("\n").length} ${m[1]}`);
      }
      for (const m of source.matchAll(keyShaped)) {
        // A log event name ("library.stream.sync.retry") is shaped like a key but nobody reads it in the UI.
        const callee = calleeOf(source, m.index!);
        if (DEV_CALLEE.test(callee) || /log/i.test(callee)) continue;
        if (!hasKey(m[1]!)) missing.push(`${file}:${source.slice(0, m.index).split("\n").length} ${m[1]}`);
      }
      for (const m of owned ? [] : source.matchAll(/(?<![\w.])(?:t|i18n\.t)\(\s*["'][\w.-]+["']\s*,\s*(["'`])[^"'`]*[A-Za-z]{2,}[^"'`]*\1|defaultValue\s*:\s*["'`][^"'`]*[A-Za-z]{2,}/g)) {
        defaults.push(`${file}:${source.slice(0, m.index).split("\n").length} ${m[0].slice(0, 120)}`);
      }
    }
    console.info(`${LOG} t() keys missing from en.json=${JSON.stringify(missing, null, 1)}`);
    console.info(`${LOG} t() calls with an English default=${JSON.stringify(defaults, null, 1)}`);
    expect({ missing, defaults }).toEqual({ missing: [], defaults: [] });
  });

  /** @req UX-I18N-02[badger-desktop] */
  it("leaves no French, Dutch, German or Spanish value identical to English, brands, units and loanwords aside", () => {
    const en = locales.en!;
    const offenders: string[] = [];
    for (const code of OTHER_CODES) {
      for (const [key, value] of Object.entries(locales[code]!)) {
        if (value === en[key] && !sameAsEnglishAllowed(code, value)) offenders.push(`${code} ${key}: "${value}"`);
      }
    }
    console.info(`${LOG} locale values identical to English=${JSON.stringify(offenders, null, 1)}`);
    expect(offenders).toEqual([]);
  });

  /** @req UX-I18N-02[badger-desktop] */
  it("translates every desktop-shell string table into all five languages", () => {
    const parity: string[] = [];
    const copies: string[] = [];
    for (const [name, table] of Object.entries(SHELL_TABLES)) {
      const en = tableValues(table.en as Record<string, unknown>);
      for (const code of CODES) {
        const entry = table[code] as Record<string, unknown> | undefined;
        if (!entry) {
          parity.push(`${name}.${code}: missing language`);
          continue;
        }
        const values = tableValues(entry);
        const extra = Object.keys(values).filter((k) => !(k in en));
        const absent = Object.keys(en).filter((k) => !(k in values));
        if (extra.length || absent.length) parity.push(`${name}.${code}: extra=${extra} missing=${absent}`);
        if (code === "en") continue;
        for (const [key, value] of Object.entries(values)) {
          if (value === en[key] && !sameAsEnglishAllowed(code, value)) copies.push(`${name}.${code}.${key}: "${value}"`);
        }
      }
    }
    console.info(`${LOG} shell tables=${Object.keys(SHELL_TABLES).length} parity=${JSON.stringify(parity)} copies=${JSON.stringify(copies, null, 1)}`);
    expect({ parity, copies }).toEqual({ parity: [], copies: [] });
  });
});
