// What only `@space/shared/profileStore` and `@space/ui/profiles` may write (UI-PROFILES-SHARED-001), shared by
// profiles-shared.test.ts (the client apps) and profiles-shared.web-apps.test.ts (the website and web players, which
// stay private, so the public client repository leaves that file out).
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

const isSource = (path: string): boolean => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path);

const sourcesIn = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourcesIn(path);
      return isSource(path) ? [path] : [];
    }),
  );
  return found.flat();
};

const sources = async (path: string): Promise<string[]> => ((await stat(path)).isDirectory() ? sourcesIn(path) : isSource(path) ? [path] : []);

/** What only `@space/shared/profileStore` and `@space/ui/profiles` may write; `only` limits a pattern to some sources. */
const OWNED = [
  { what: "a library with no profile moves (use NO_LIBRARY_MOVES)", pattern: /listViewingProfileIds:\s*async\s*\(\)\s*=>\s*\[\]/ },
  { what: "a localStorage wrapper (use localStorageProfileStorage)", pattern: /getItem:\s*async\s*\(\w+\)\s*=>\s*(window\.)?localStorage\.getItem/ },
  { what: "Parrot's own avatar menu or Profiles section", pattern: /function (ParrotWebProfileMenu|ProfilesSection)\(|parrotProfileMoves|parrotWebMoves/, only: "apps/parrot/" },
];

/**
 * Every own copy of an OWNED piece under `dirs` (repo-relative), as `<file>: <what>`.
 * Files are read side by side: one after another, each slow read of a busy CI disk added up, and 260 files took 7.8 s,
 * past the 5 s test limit (quick checks run 103010).
 */
export const ownCopies = async (dirs: readonly string[]): Promise<string[]> => {
  const started = performance.now();
  const files = (await Promise.all(dirs.map((dir) => sources(join(ROOT, dir))))).flat();
  const listed = performance.now();
  const found = await Promise.all(
    files.map(async (file) => {
      const text = await readFile(file, "utf8");
      return OWNED.filter(({ pattern, only }) => (!only || file.includes(`/${only}`)) && pattern.test(text)).map(({ what }) => `${file.slice(ROOT.length + 1)}: ${what}`);
    }),
  );
  console.info(`[UI-PROFILES-SHARED] ${files.length} files listed in ${Math.round(listed - started)} ms, read in ${Math.round(performance.now() - listed)} ms`);
  return found.flat();
};
