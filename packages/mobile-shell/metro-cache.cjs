// Metro's transform cache, shared between the Android release jobs and hosts through the build-cache server
// (REL-ENV-45, .infra/build-cache). React Native's Gradle plugin always bundles with --reset-cache, which empties
// Metro's local FileStore (Server.js calls clear() on every store), so every release job transformed all its modules
// from scratch (81 s on an idle host, 7 min on a loaded one). The remote store's clear() is a no-op, so it survives.
//
// Off unless the job's setup (the CI script android-build-cache.sh) exported SF_METRO_CACHE_URL and the job has
// SF_BUILD_CACHE_TOKEN: local dev, iOS builds and the F-Droid recipe get the config back untouched. Only builds of a
// protected ref (SF_BUILD_CACHE_WRITE=1: staging, main, Android release tags) write; every other build only reads, so a branch
// build never puts its transforms where a release reads them.
//
// The remote key is Metro's own transform key (file content, project-relative path, transformer config, cacheVersion)
// with this file's fingerprint appended to cacheVersion: every env var the app's Babel plugins inline or read, the
// lockfile entries of every package a transform can run (the Babel config's presets and plugins, Metro's transformer,
// Babel transformer and minifier, and everything they depend on, with their patches), and the app's own Babel config
// and plugin sources (each app has its own key). The rest of bun.lock changes with nearly every release (another app's
// dependency) and never changes a transform, so it stays out: with the whole lockfile in the key the first build of
// every release missed all its modules. A lockfile this file cannot read, or a package it cannot find there, puts the
// whole lockfile back in. The only workspace file those plugins load, scripts/dev-stack-lib.mjs, is for dev transforms
// alone, and a release bundle is never one. Local Metro trusts the developer's machine to reset its cache; a store
// shared across commits and hosts cannot.
//
// A down, slow or refusing server never fails or stalls the bundle: each request has a hard deadline, and the
// first failure switches the store off for the rest of the build (one warning), so it costs about one deadline
// (the requests in flight fail together). The deadline starts when the request gets one of the HTTP agent's
// sockets, not while it waits for one: Metro asks for thousands of modules at once, and a healthy server's queue
// otherwise outlasted the deadline and switched the store off after the first thousand hits.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// Every env var the apps' Babel config and plugins read (apps/*/mobile/babel-plugin-*.js), plus Babel's own mode vars.
// SF_FOSS (resolver only, foss.cjs) and SF_ERROR_REPORT_SOURCEMAPS (serializer only, @space/error-report/metro) are
// not here: they never change a module's transform, and keeping them out lets the Play and F-Droid builds share it.
const KEY_ENV = [
  "PARROT_API_BASE_URL",
  "PARROT_METADATA_TICKETS",
  "SF_DEV_TICKET_KEY",
  "SF_DEV_API_BASE_URL",
  "SF_METADATA_TICKETS",
  "EXPO_PUBLIC_METADATA_URL",
  "SF_LOCAL_METADATA",
  "SF_SIMULATOR_BUILD",
  "PLATFORM_NAME",
  "CONFIGURATION",
  "BABEL_ENV",
  "NODE_ENV",
];

// Metro's HttpStore default (its agent's maxSockets): never more requests in flight than it has sockets.
const SOCKETS = 64;

/** The app's Babel config and plugin sources, whose content goes into the remote key. */
function keyFiles(appDir) {
  return fs
    .readdirSync(appDir)
    .filter((f) => /^babel(\.config|-plugin-.+)\.js$/.test(f))
    .sort()
    .map((f) => path.join(appDir, f));
}

/** The npm package a Babel config entry or a module path names, or null for the app's own files. */
function packageOf(spec) {
  if (typeof spec !== "string") return null;
  const inModules = spec.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/);
  if (inModules) return inModules[1];
  const name = spec.replace(/^module:/, "");
  if (name.startsWith(".") || path.isAbsolute(name)) return null;
  return name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");
}

/** The packages a transform runs: the Babel config's presets and plugins (overrides too), and Metro's transformer,
 * Babel transformer and minifier. Null when the Babel config is not a plain object (it could pick them at run time). */
function transformRoots(appDir, config) {
  const babel = require(path.join(appDir, "babel.config.js"));
  if (babel == null || typeof babel !== "object") return null;
  const roots = new Set(["@babel/core"]);
  const add = (spec) => {
    const name = packageOf(spec);
    if (name) roots.add(name);
  };
  const walk = (c) => {
    for (const entry of [...(c.presets ?? []), ...(c.plugins ?? [])]) add(Array.isArray(entry) ? entry[0] : entry);
    for (const o of c.overrides ?? []) walk(o);
  };
  walk(babel);
  add(config.transformerPath);
  add(config.transformer?.babelTransformerPath);
  add(config.transformer?.minifierPath);
  return [...roots];
}

/** Splits a bun.lock package key ("a/@b/c/d") into its package names (["a", "@b/c", "d"]). */
function lockPath(key) {
  const parts = key.split("/");
  const names = [];
  for (let i = 0; i < parts.length; i++) names.push(parts[i].startsWith("@") ? `${parts[i]}/${parts[++i]}` : parts[i]);
  return names;
}

/**
 * The bun.lock entries (and patches) of `roots` and everything they depend on, as resolved from the app's workspace,
 * in a stable order; null when the lockfile cannot be read or a root is not in it.
 */
function lockClosure(lockText, workspaceDir, roots, root) {
  let lock;
  try {
    lock = JSON.parse(lockText.replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return null;
  }
  const packages = lock.packages ?? {};
  const workspace = lock.workspaces?.[workspaceDir]?.name;
  if (!workspace) return null;
  // bun's resolution: the most nested entry under the requiring package's own path wins
  const resolve = (from, name) => {
    for (let at = lockPath(from); ; at.pop()) {
      const key = [...at, name].join("/");
      if (packages[key]) return key;
      if (at.length === 0) return null;
    }
  };
  const seen = new Map();
  const todo = [];
  for (const name of roots) {
    const key = resolve(workspace, name);
    if (!key) return null;
    todo.push(key);
  }
  while (todo.length) {
    const key = todo.pop();
    if (seen.has(key)) continue;
    const entry = packages[key];
    seen.set(key, entry);
    const meta = entry.find((part) => part && typeof part === "object" && !Array.isArray(part)) ?? {};
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
      for (const name of Object.keys(meta[field] ?? {})) {
        const dep = resolve(key, name);
        if (dep && !seen.has(dep)) todo.push(dep);
      }
  }
  const patched = lock.patchedDependencies ?? {};
  const out = [];
  for (const key of [...seen.keys()].sort()) {
    const entry = seen.get(key);
    out.push(`${key} ${JSON.stringify(entry)}`);
    const patch = patched[entry[0]];
    if (patch) out.push(`${patch} ${fs.readFileSync(path.join(root, patch), "utf-8")}`);
  }
  return out.join("\n");
}

function fingerprint(appDir, config, env) {
  const hash = crypto.createHash("sha256");
  for (const name of KEY_ENV) hash.update(`${name}=${(env[name] ?? "").trim()}\n`);
  const root = path.resolve(appDir, "../../..");
  const lockText = fs.readFileSync(path.join(root, "bun.lock"), "utf-8");
  const roots = transformRoots(appDir, config);
  const closure = roots && lockClosure(lockText, path.relative(root, appDir), roots, root);
  hash.update(closure == null ? `bun.lock\n${lockText}` : `bun.lock transform packages\n${closure}`);
  for (const file of keyFiles(appDir)) hash.update(`${path.basename(file)}\n`).update(fs.readFileSync(file));
  return hash.digest("hex").slice(0, 32);
}

/** Metro's HttpStore, behind a deadline and a breaker, read-only unless `write`, counting what it does. */
function forgivingStore(HttpStore, { url, token, write, timeoutMs, log }) {
  const http = new HttpStore({
    endpoint: `${url.replace(/\/+$/, "")}/metro`,
    headers: { Authorization: `Bearer ${token}` },
    timeout: timeoutMs,
    maxSockets: SOCKETS,
  });
  const count = { hits: 0, misses: 0, writes: 0, skipped: 0 };
  let off = false;
  let inFlight = 0;
  const waiting = [];
  // runs `request` once a socket is free, then gives it `timeoutMs` to answer
  const call = async (request) => {
    if (inFlight >= SOCKETS) await new Promise((resolve) => waiting.push(resolve));
    else inFlight++;
    let timer;
    try {
      if (off) return null;
      return await Promise.race([
        request(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      const next = waiting.shift();
      if (next) next();
      else inFlight--;
    }
  };
  const fail = (what, err) => {
    if (off) return;
    off = true;
    log.warn(`[metro-cache] remote ${what} failed (${err && err.message}); building without the remote cache from here`);
  };
  return {
    name: "SpaceFleetRemoteStore",
    async get(key) {
      if (off) return null;
      try {
        const value = await call(() => http.get(key));
        if (off) return null;
        if (value == null) count.misses++;
        else count.hits++;
        return value;
      } catch (err) {
        fail("read", err);
        return null;
      }
    },
    async set(key, value) {
      if (!write) {
        count.skipped++;
        return;
      }
      if (off) return;
      try {
        await call(() => http.set(key, value));
        if (off) return;
        count.writes++;
      } catch (err) {
        fail("write", err);
      }
    },
    // Metro's --reset-cache (which React Native's release bundling always passes) clears every store; the shared one
    // stays, which is the point of it.
    clear() {},
    summary() {
      return `[metro-cache] remote ${url}: ${count.hits} hits, ${count.misses} misses, ${count.writes} writes${write ? "" : ` (read-only, ${count.skipped} not written)`}${off ? ", switched off after a failure" : ""}`;
    },
  };
}

/**
 * `config` with the shared transform cache after its local stores, when the job asked for it; `config` itself otherwise.
 * `appDir` is the app's directory (metro.config.js's __dirname): Metro's own metro-cache is resolved from it.
 */
function withRemoteCache(config, appDir, env = process.env, log = console, { timeoutMs = 3000 } = {}) {
  const url = env.SF_METRO_CACHE_URL;
  const token = env.SF_BUILD_CACHE_TOKEN;
  if (!url || !token) return config;
  const metroConfig = require.resolve("metro-config", {
    paths: [path.dirname(require.resolve("@react-native/metro-config", { paths: [appDir] }))],
  });
  const { HttpStore } = require(require.resolve("metro-cache", { paths: [path.dirname(metroConfig)] }));
  const store = forgivingStore(HttpStore, { url, token, write: env.SF_BUILD_CACHE_WRITE === "1", timeoutMs, log });
  process.once("exit", () => console.log(store.summary()));
  return {
    ...config,
    cacheVersion: `${config.cacheVersion ?? ""}|remote:${fingerprint(appDir, config, env)}`,
    cacheStores: [...config.cacheStores, store],
  };
}

module.exports = { withRemoteCache, KEY_ENV, keyFiles, lockClosure };
