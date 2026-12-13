/**
 * Every text on the Jellyfin plugin's configuration page comes from its TEXT table, in the five app languages.
 *
 * @req UX-I18N-02[badger-jellyfin]  every key exists in en, fr, nl, de and es with the same placeholders; no English
 * sentence is left in the markup or the script, and a French page shows no English sentence
 * @req UX-I18N-03[badger-jellyfin]  French uses U+202F before ; : ! ? and inside « », and the typographic apostrophe;
 * German writes real umlauts, never ae/oe/ue stand-ins
 * @regression-proof Chris 2026-12-12: "make sure all text in all apps is translated"
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

const PAGE = join(import.meta.dirname, "..", "..", "Jellyfin.Plugin.SpaceBadger", "Configuration", "configPage.html");
const HTML = readFileSync(PAGE, "utf8");
const SCRIPT = HTML.slice(HTML.indexOf("<script"), HTML.lastIndexOf("</script>"));
const LANGUAGES = ["en", "fr", "nl", "de", "es"] as const;
const log = (...args: unknown[]) => console.info("[jellyfin-i18n]", ...args);

type Table = Record<string, Record<string, string>>;

/** The TEXT literal from the page script, evaluated on its own (it is plain data). */
function textTable(): Table {
  const start = SCRIPT.indexOf("var TEXT = {");
  if (start < 0) return {};
  let depth = 0;
  let inString: string | null = null;
  const from = SCRIPT.indexOf("{", start);
  for (let i = from; i < SCRIPT.length; i++) {
    const c = SCRIPT[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === inString) inString = null;
    } else if (c === "'" || c === '"') inString = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return new Function(`return ${SCRIPT.slice(from, i + 1)};`)() as Table;
  }
  return {};
}

const TEXT = textTable();
const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

async function openPage(lang: string, status: Record<string, unknown>, failing: string[] = []) {
  const dom = new JSDOM(HTML.replace('<html lang="en">', `<html lang="${lang}">`), {
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const alerts: string[] = [];
  const win = dom.window as unknown as Record<string, unknown> & typeof dom.window;
  win.ApiClient = {
    getUrl: (path: string) => path,
    ajax: (options: { url: string }) => {
      if (failing.includes(options.url)) return Promise.reject(new Error("down"));
      if (options.url === "SpaceBadger/Status") return Promise.resolve(status);
      return Promise.resolve({});
    },
    getPluginConfiguration: () => Promise.resolve({}),
    getUsers: () => Promise.resolve([{ Id: "u1", Name: "chris" }]),
  };
  win.Dashboard = { alert: (m: string) => alerts.push(m), showLoadingMsg: () => {}, hideLoadingMsg: () => {} };
  win.eval(dom.window.document.querySelector("script")!.textContent!);
  const page = dom.window.document.querySelector("#SpaceBadgerConfigPage")!;
  page.dispatchEvent(new dom.window.Event("pageshow"));
  await flush();
  const $ = (id: string) => dom.window.document.getElementById(id) as HTMLElement;
  /** What the user sees: the page text without the script that ships the TEXT table. */
  const text = () => {
    const shown = page.cloneNode(true) as Element;
    for (const script of shown.querySelectorAll("script")) script.remove();
    return (shown.textContent ?? "").replace(/\s+/g, " ");
  };
  const close = () => {
    page.dispatchEvent(new dom.window.Event("pagehide"));
    dom.window.close();
  };
  return { dom, $, text, alerts, close };
}

const FUTURE = new Date(Date.now() + 5 * 60_000).toISOString();
const PROFILES = [
  { id: "p1", name: "Kids" },
  { id: "p2", name: "Chris" },
];
/** Paid off, profile deleted, key rejected, update required, a sync error: every status line and banner but sign-out. */
const BUSY_STATUS = {
  keyFilePath: "/x/library.key",
  serverPicker: true,
  keyFilePresent: true,
  serviceRunning: true,
  downloadStatus: "ok",
  owner: "chris",
  lastSyncAt: "2026-12-01T10:00:00Z",
  lastSyncError: "boom",
  lastChangedFiles: 3,
  service: {
    state: "update_required",
    signedIn: true,
    email: "a@b.c",
    accessState: "unpaid",
    wipeAt: "2027-01-15T00:00:00Z",
    libraryVersion: 4,
    mediaCount: 12,
    profileNeeded: "deleted",
    profile: PROFILES[0],
    profiles: PROFILES,
    keyRejected: true,
    updateRequired: { message: "SpaceFleet has been updated." },
  },
};
/** Signed out by the server, pairing failed: the other banner and the pairing block. */
const SIGNED_OUT_STATUS = {
  keyFilePath: "/x/library.key",
  serverPicker: false,
  keyFilePresent: false,
  serviceRunning: false,
  serviceError: "crash",
  lastChangedFiles: 0,
  service: {
    state: "signed_out",
    signedOutReason: "api_401",
    signedIn: false,
    accessState: "free",
    libraryVersion: 0,
    mediaCount: 0,
    pairing: { state: "failed", error: "net", shortCode: "ABCD1234", expiresAt: FUTURE, qrPayload: "q" },
  },
};
const PICK_STATUS = {
  ...SIGNED_OUT_STATUS,
  service: { ...SIGNED_OUT_STATUS.service, state: "needs_profile", signedIn: true, profiles: PROFILES, pairing: null },
};

/** Fragments of the English texts between placeholders that are real sentences (two words or more). */
function englishFragments(): string[] {
  return Object.values(TEXT.en ?? {})
    .flatMap((value) => value.split(/\{\w+\}/))
    .map((part) => part.trim().replace(/^[\s,.:;()“”]+|[\s,.:;()“”]+$/g, ""))
    .filter((part) => /[A-Za-z]{2,}[\s\S]*\s[A-Za-z]{2,}/.test(part));
}

describe("Jellyfin configuration page: every text in five languages (UX-I18N-02)", () => {
  it("has a TEXT table with the same keys and placeholders in en, fr, nl, de and es", () => {
    const keys = Object.keys(TEXT.en ?? {});
    log("languages", Object.keys(TEXT), "keys", keys.length);
    expect(Object.keys(TEXT).sort()).toEqual([...LANGUAGES].sort());
    expect(keys.length).toBeGreaterThan(80);
    const gaps: string[] = [];
    for (const lang of LANGUAGES) {
      const table = TEXT[lang];
      for (const key of keys) {
        if (!table[key]?.trim()) gaps.push(`${lang}.${key} missing`);
        else if (placeholders(table[key]).join() !== placeholders(TEXT.en[key]).join()) gaps.push(`${lang}.${key} placeholders`);
        else if (lang !== "en" && table[key] === TEXT.en[key] && /\s/.test(table[key])) gaps.push(`${lang}.${key} same as English`);
      }
      for (const key of Object.keys(table)) if (!(key in TEXT.en)) gaps.push(`${lang}.${key} not in en`);
    }
    log("gaps", gaps);
    expect(gaps).toEqual([]);
  });

  it("uses only keys that exist, in the markup and the script", () => {
    const used = new Set<string>();
    for (const m of HTML.matchAll(/data-sb-(?:t|label)="(\w+)"/g)) used.add(m[1]);
    for (const m of SCRIPT.matchAll(/\bt\('(\w+)'/g)) used.add(m[1]);
    const unknown = [...used].filter((key) => !(key in (TEXT.en ?? {})));
    log("keys used", used.size, "unknown", unknown);
    expect(used.size).toBeGreaterThan(40);
    expect(unknown).toEqual([]);
  });

  it("keeps no English sentence in the markup", () => {
    const markup = HTML.slice(0, HTML.indexOf("<script"))
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<code[^>]*>[\s\S]*?<\/code>/g, "");
    const texts = [...markup.matchAll(/>([^<]*[A-Za-z]{2,}[^<]*)</g)].map((m) => m[1].trim()).filter((s) => s && s !== "Badger");
    const attributes = [...markup.matchAll(/\s(?:label|title|placeholder|aria-label|alt)="([^"]+)"/g)].map((m) => m[1]);
    log("markup texts", texts, "text attributes", attributes);
    expect([...texts, ...attributes]).toEqual([]);
  });

  it("writes French with U+202F and ’, and German with real umlauts", () => {
    const problems: string[] = [];
    for (const [key, value] of Object.entries(TEXT.fr ?? {})) {
      if (/[^\u202f][;:!?»]/.test(value.replace(/https?:\/\/\S+|\{\w+\}|\d:\d/g, ""))) problems.push(`fr.${key} needs U+202F: ${value}`);
      if (/«[^\u202f]/.test(value)) problems.push(`fr.${key} needs U+202F after «: ${value}`);
      if (value.includes("'")) problems.push(`fr.${key} uses ' instead of ’: ${value}`);
    }
    const standIns = /\b\w*(fuer|ueber|koenn|muess|Schluessel|oeffn|waehl|Geraet|spaet|zurueck|loesch|aender)\w*/i;
    for (const [key, value] of Object.entries(TEXT.de ?? {})) {
      if (standIns.test(value)) problems.push(`de.${key} stand-in: ${value}`);
    }
    log("typography problems", problems);
    expect(Object.keys(TEXT.fr ?? {}).length).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  it.each([
    ["fr-FR", "fr"],
    ["nl", "nl"],
    ["de-DE", "de"],
    ["es-MX", "es"],
  ])("shows no English sentence on a %s page, in any state", async (htmlLang, lang) => {
    const fragments = englishFragments();
    expect(fragments.length).toBeGreaterThan(50);
    const leaks: string[] = [];
    for (const [name, status] of [
      ["busy", BUSY_STATUS],
      ["signed out", SIGNED_OUT_STATUS],
      ["pick", PICK_STATUS],
    ] as const) {
      const page = await openPage(htmlLang, status);
      const body = page.text();
      for (const fragment of fragments) {
        const own = Object.values(TEXT[lang]).some((value) => value.includes(fragment));
        if (!own && body.includes(fragment)) leaks.push(`${name}: ${fragment}`);
      }
      for (const field of page.dom.window.document.querySelectorAll("[data-sb-label]")) {
        const key = field.getAttribute("data-sb-label")!;
        if (field.getAttribute("label") !== TEXT[lang][key]) leaks.push(`${name}: label ${key}=${field.getAttribute("label")}`);
      }
      if (name === "busy") log(htmlLang, "status lines:", page.$("sbStatus").textContent);
      page.close();
    }
    log(htmlLang, "English left:", leaks);
    expect(leaks).toEqual([]);
  });

  it("speaks French in the status lines, banners and toasts", async () => {
    const page = await openPage("fr-FR", BUSY_STATUS, ["SpaceBadger/Sync"]);
    page.$("sbSyncNow").click();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    const status = page.$("sbStatus").textContent ?? "";
    log("fr status", status, "alerts", page.alerts);
    expect(status).toContain(TEXT.fr.state_update_required);
    expect(status).toContain("15 janvier 2027");
    expect(page.$("sbUnpaid").textContent).toContain("15 janvier 2027");
    expect(page.alerts).toEqual([TEXT.fr.syncFailed]);
    page.close();
  });

  it("falls back to English for a language the page does not know", async () => {
    const page = await openPage("ja", SIGNED_OUT_STATUS);
    expect(page.$("sbSyncNow").textContent).toBe(TEXT.en.syncNow);
    page.close();
  });
});
