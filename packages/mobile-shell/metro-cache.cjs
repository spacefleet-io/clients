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
// lockfile (Babel preset and plugin versions), and the app's own Babel config and plugin sources (each app has its own
// key). The only workspace file those plugins load, scripts/dev-stack-lib.mjs, is for dev transforms alone, and a
// release bundle is never one. Local Metro trusts the developer's machine to reset its cache; a store shared across
// commits and hosts cannot.
//
// A down, slow or refusing server never fails or stalls the bundle: each request has a hard deadline, and the first
// failure switches the store off for the rest of the build (one warning), so it costs at most one deadline.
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

/** The files whose content goes into the remote key: the lockfile, and the app's Babel config and plugins. */
function keyFiles(appDir) {
  const babel = fs
    .readdirSync(appDir)
    .filter((f) => /^babel(\.config|-plugin-.+)\.js$/.test(f))
    .sort()
    .map((f) => path.join(appDir, f));
  return [path.resolve(appDir, "../../../bun.lock"), ...babel];
}

function fingerprint(appDir, env) {
  const hash = crypto.createHash("sha256");
  for (const name of KEY_ENV) hash.update(`${name}=${(env[name] ?? "").trim()}\n`);
  for (const file of keyFiles(appDir)) hash.update(`${path.basename(file)}\n`).update(fs.readFileSync(file));
  return hash.digest("hex").slice(0, 32);
}

/** Metro's HttpStore, behind a deadline and a breaker, read-only unless `write`, counting what it does. */
function forgivingStore(HttpStore, { url, token, write, timeoutMs, log }) {
  const http = new HttpStore({
    endpoint: `${url.replace(/\/+$/, "")}/metro`,
    headers: { Authorization: `Bearer ${token}` },
    timeout: timeoutMs,
  });
  const count = { hits: 0, misses: 0, writes: 0, skipped: 0 };
  let off = false;
  const deadline = (promise) => {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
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
        const value = await deadline(http.get(key));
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
        await deadline(http.set(key, value));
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
    cacheVersion: `${config.cacheVersion ?? ""}|remote:${fingerprint(appDir, env)}`,
    cacheStores: [...config.cacheStores, store],
  };
}

module.exports = { withRemoteCache, KEY_ENV, keyFiles };
