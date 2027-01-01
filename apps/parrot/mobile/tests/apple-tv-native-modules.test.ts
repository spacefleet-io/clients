/**
 * @test-id PARROT-APPLE-TV-NATIVE-MODULES-001
 * @level unit
 * @req PAR-TV-01[parrot-tv]
 * @why The Parrot Apple TV app (target ParrotTV) links the same native modules as the iPhone app, minus the ones
 *   react-native.config.js keeps out of the tvOS target (PARROT_APPLE_TV=1). React Native's autolinking silently drops
 *   a pod whose podspec declares no tvOS platform, and the JS that needs it then dies at launch (Badger's Apple TV hit
 *   this with react-native-quick-base64 on 2026-11-13, MOBILE-APPLE-TV-NATIVE-MODULES-001). So every native dependency
 *   the TV keeps must declare tvOS in its podspec: AudioPlayback, MediaProxy, MediaVolume and the community modules.
 *   And the phone and the TV run the same JavaScript, so each file that loads a module the TV leaves out is listed here
 *   with what keeps the TV off it: on release run 108035 the library was opened through one that was not.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const mobile = resolve(__dirname, "..");
const requireFromMobile = createRequire(join(mobile, "package.json"));

type RnConfig = { dependencies: Record<string, { root?: string; platforms?: { ios?: unknown } }> };

// The app declares only the variables its own code reads (src/declarations.d.ts); this one is the Podfile's.
const env: Record<string, string | undefined> = process.env;

/** react-native.config.js as autolinking sees it: the TV target's (ios/Podfile runs it with PARROT_APPLE_TV=1) or the phone's. */
function rnConfig(appleTv: boolean): RnConfig {
  const path = join(mobile, "react-native.config.js");
  const before = env.PARROT_APPLE_TV;
  if (appleTv) env.PARROT_APPLE_TV = "1";
  else delete env.PARROT_APPLE_TV;
  try {
    delete requireFromMobile.cache[requireFromMobile.resolve(path)];
    return requireFromMobile(path) as RnConfig;
  } finally {
    if (before === undefined) delete env.PARROT_APPLE_TV;
    else env.PARROT_APPLE_TV = before;
    delete requireFromMobile.cache[requireFromMobile.resolve(path)];
  }
}

const tvConfig = () => rnConfig(true);

/** The modules a config leaves out of iOS (`platforms.ios: null`). */
const iosExcluded = (config: RnConfig) =>
  Object.entries(config.dependencies)
    .filter(([, dep]) => dep.platforms?.ios === null)
    .map(([name]) => name);

function packageRoot(name: string, config: RnConfig): string {
  const root = config.dependencies[name]?.root;
  if (root) return root;
  try {
    return dirname(requireFromMobile.resolve(`${name}/package.json`));
  } catch {
    return join(mobile, "node_modules", name);
  }
}

/**
 * A podspec restricts its platforms with a literal `s.platform = :ios`, a literal `s.platforms = { ... }` hash or
 * per-platform deployment targets; then tvOS must be named. No such line builds for every platform, and
 * `s.platforms = min_supported_versions` is React Native's own helper, which lists tvOS in react-native-tvos.
 */
function podspecSupportsTvos(podspec: string): boolean {
  const restricts = /^\s*s\.platform\s*=\s*:|^\s*s\.platforms\s*=\s*\{|^\s*s\.\w+\.deployment_target\s*=/m.test(podspec);
  return !restricts || /:tvos\b|\btvos\s*:|\.tvos\.deployment_target\b/.test(podspec);
}

const shell = resolve(mobile, "../../../packages/mobile-shell");
const upload = resolve(mobile, "../../../packages/mobile-upload");

/** A module's `import`, `export … from`, `import()` and `require()` specifiers, without the type-only ones. */
const valueImports = (source: string): string[] =>
  [...source.matchAll(/^(?:import|export)\s(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']|\b(?:import|require)\(\s*["']([^"']+)["']/gm)].map((match) => (match[1] ?? match[2]) as string);

/** Whether a source file of a package loads React Native's `NativeModules`, itself or through its own files. */
function loadsNativeModules(file: string, seen = new Set<string>()): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  const source = readFileSync(file, "utf8");
  if (/\bNativeModules\b/.test(source)) return true;
  return valueImports(source)
    .filter((specifier) => specifier.startsWith("."))
    .some((specifier) => {
      const base = resolve(dirname(file), specifier);
      const path = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((candidate) => /\.tsx?$/.test(candidate) && existsSync(candidate));
      if (!path) throw new Error(`${file}: ${specifier} not found`);
      return loadsNativeModules(path, seen);
    });
}

const uploadExports = (JSON.parse(readFileSync(join(upload, "package.json"), "utf8")) as { exports: Record<string, string> }).exports;

/** Whether importing `specifier` needs a module the TV leaves out; `@space/mobile-upload` also has entries in plain JavaScript. */
function needsExcluded(specifier: string, excluded: string[]): boolean {
  const name = excluded.find((candidate) => specifier === candidate || specifier.startsWith(`${candidate}/`));
  if (!name) return false;
  if (name !== "@space/mobile-upload") return true;
  const entry = uploadExports[`.${specifier.slice(name.length)}`];
  if (!entry) throw new Error(`${specifier} is not an entry of ${name}`);
  return loadsNativeModules(join(upload, entry));
}

/** The app's own source and the shell's, as `<file> -> <module the TV leaves out>`. */
const excludedImports = (excluded: string[]): string[] =>
  [join(mobile, "src"), join(shell, "src")].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) =>
        valueImports(readFileSync(join(root, file), "utf8"))
          .filter((specifier) => needsExcluded(specifier, excluded))
          .map((specifier) => `${relative(resolve(mobile, "../../.."), join(root, file))} -> ${specifier}`),
      ),
  );

/** What keeps the Apple TV from calling each of them. */
const KEPT_OFF_THE_TV: Record<string, string> = {
  "apps/parrot/mobile/src/lib/libraryCodec.ts -> @space/mobile-upload/deflate": "the Apple TV takes the JavaScript codec",
  "apps/parrot/mobile/src/lib/coverCopies.ts -> @bam.tech/react-native-image-resizer": "no picture pass runs on the Apple TV and its conversion saves no cover; the rest is editing, which a TV has not",
  "apps/parrot/mobile/src/lib/addMusicPictures.ts -> @bam.tech/react-native-image-resizer": "adding music is the phone's (PAR-UP-17)",
  "apps/parrot/mobile/src/lib/addMusicAccount.ts -> @space/mobile-upload": "adding music is the phone's (PAR-UP-17)",
  "apps/parrot/mobile/src/lib/addMusicWiring.ts -> @space/mobile-upload": "adding music is the phone's (PAR-UP-17)",
  "apps/parrot/mobile/src/state/addMusic.tsx -> @space/mobile-upload": "adding music is the phone's (PAR-UP-17)",
  "apps/parrot/mobile/src/state/manage.tsx -> react-native-image-picker": "editing is the phone's (PAR-TV-01)",
  "packages/mobile-shell/src/pairing-approve/qrScanner.ts -> react-native-camera-kit": "a TV shows the code, the phone scans it",
};

/** The modules the iPhone app links and the Apple TV app leaves out. */
function tvOnlyExcluded(): string[] {
  const phone = new Set(iosExcluded(rnConfig(false)));
  return iosExcluded(tvConfig())
    .filter((name) => !phone.has(name))
    .sort();
}

describe("the Parrot Apple TV target links every native module its JS needs", () => {
  it("leaves out of the TV only the camera, photo picker, image resizer and music upload, beyond what the iPhone leaves out", () => {
    const tvOnly = tvOnlyExcluded();
    console.info("[parrot-apple-tv-native-modules] excluded from tvOS only:", tvOnly.join(", "));
    // Music is added from the phone or the computer, never from a TV (PAR-UP-17).
    expect(tvOnly).toEqual([
      "@bam.tech/react-native-image-resizer",
      "@space/mobile-upload",
      "react-native-camera-kit",
      "react-native-image-picker",
    ]);
  });

  it("@bugfix @regression-proof every file that loads a module the TV leaves out is known to stay off it", () => {
    const found = excludedImports(tvOnlyExcluded()).sort();
    console.info("[parrot-apple-tv-native-modules] loads a module the TV leaves out:", found.join(", "));
    // A new line here: give the Apple TV another way, or keep it away from that code, then say how in KEPT_OFF_THE_TV.
    expect(found).toEqual(Object.keys(KEPT_OFF_THE_TV).sort());
  });

  it("every podspec dependency the TV keeps declares tvOS", () => {
    const pkg = JSON.parse(readFileSync(join(mobile, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    const config = tvConfig();
    const names = new Set([...Object.keys(pkg.dependencies), ...Object.keys(config.dependencies)]);
    const checked: string[] = [];
    const missing: string[] = [];
    for (const name of names) {
      if (config.dependencies[name]?.platforms?.ios === null) continue;
      const root = packageRoot(name, config);
      let podspecs: string[];
      try {
        podspecs = readdirSync(root).filter((f) => f.endsWith(".podspec"));
      } catch {
        continue;
      }
      for (const file of podspecs) {
        checked.push(`${name}/${file}`);
        if (!podspecSupportsTvos(readFileSync(join(root, file), "utf8"))) missing.push(`${name}/${file}`);
      }
    }
    console.info("[parrot-apple-tv-native-modules] podspecs checked:", checked.join(", "));
    expect(checked).toContain("react-native-quick-base64/react-native-quick-base64.podspec");
    expect(checked).toContain("@space/mobile-audio-playback/AudioPlayback.podspec");
    expect(missing).toEqual([]);
  });
});
