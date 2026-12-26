import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryDb } from "@space/library-db-runtime";
import type * as MetadataClientModule from "@space/metadata-client";
import { SHOW_CHECKS_SETTING_KEY, type ShowChecks } from "@space/metadata-client";
import type { TitleDetails } from "@space/shared/api";
import type { MediaDetails, MediaEpisode, MediaRow } from "@space/shared/libraryTypes";
import { applyShowMerge, mergeShowEpisodes, showAnswer, showRefreshResult } from "@space/shared/showEpisodes";
import { loadIntegrationConfig } from "../src/config";
import { IntegrationRuntime } from "../src/runtime";

/**
 * LIB-SHOW-01 (badger-jellyfin): the sidecar looks for new episodes of the shows in the library. The merge, the
 * two-device case and "may this copy publish" are the shared LibraryDb's (packages/library-db-runtime/tests); this
 * covers what the sidecar brings: when it runs, in which language, and what stops it.
 */

const API = "http://api.test";
const started: ShowChecks[] = [];

// The checks start a minute after the library opened and leave 2 s between shows: here at once.
vi.mock("@space/metadata-client", async (original) => {
  const actual = await original<typeof MetadataClientModule>();
  return {
    ...actual,
    startShowChecks: (deps: Parameters<typeof actual.startShowChecks>[0]) => {
      const checks = actual.startShowChecks({ ...deps, startDelayMs: 0, sleep: async () => undefined });
      started.push(checks);
      return checks;
    },
  };
});

const phase = (test: string, message: string, data?: unknown) =>
  console.info(`[${test}] ${message}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const episode = (episodeNumber: number, name: string): MediaEpisode => ({
  id: `ep-${episodeNumber}`,
  seasonNumber: 1,
  episodeNumber,
  name,
  overview: "Stored.",
  stillPath: "/still.jpg",
  airDate: "2020-01-01",
});

const show = {
  id: "show-1",
  type: "tv",
  catalogId: 42,
  title: "Running show",
  genres: [],
  progressPct: 0,
  totalEpisodes: 1,
  addedAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as unknown as MediaRow;

/** What the metadata service answers: the stored first episode and a new second one. */
const answer = {
  status: "Returning Series",
  nextEpisodeAirDate: null,
  totalEpisodes: 2,
  seasons: [{ seasonNumber: 1, name: "Season 1", overview: null, posterPath: null, episodeCount: 2, airDate: "2020-01-01" }],
  episodes: [1, 2].map((episodeNumber) => ({
    seasonNumber: 1,
    episodeNumber,
    name: `Answered ${episodeNumber}`,
    overview: "Answered.",
    stillPath: "/still.jpg",
    airDate: "2020-01-01",
  })),
} as unknown as TitleDetails;

/** In-memory LibraryDb with the real merge; `events` records the order of what the check does to it. */
class FakeLibraryDb {
  readonly events: string[] = [];
  readonly settings = new Map<string, string>();
  episodes = [episode(1, "One")];
  caughtUp = true;
  /** What the server has and this copy does not yet: applied by the next sync. */
  remote: (() => void) | null = null;

  getVersion() {
    return 7;
  }
  listMedia() {
    return [show];
  }
  listArtworkToCopy() {
    return [];
  }
  getMediaDetails() {
    return { ...show, cast: [], playlistIds: [], seasons: [], episodes: this.episodes, trailers: [], files: [] } as unknown as MediaDetails;
  }
  getSetting(key: string) {
    const value = this.settings.get(key);
    return value === undefined ? null : { value, updatedAt: show.updatedAt };
  }
  setSetting(key: string, value: string) {
    this.events.push(`setting ${key}`);
    this.settings.set(key, value);
  }
  flushPending() {
    this.events.push("flush");
    return Promise.resolve();
  }
  syncFromRemoteIfNewer() {
    this.events.push("sync");
    const remote = this.remote;
    this.remote = null;
    remote?.();
    return Promise.resolve(remote !== null);
  }
  isCaughtUp() {
    return Promise.resolve(this.caughtUp);
  }
  refreshShowEpisodes(mediaId: string, item: TitleDetails) {
    this.events.push("merge");
    const stored = { seasons: [], episodes: this.episodes, totalEpisodes: 1 };
    const listed = showAnswer(item);
    const merge = mergeShowEpisodes({ mediaId, stored, answer: listed, mode: "refresh", today: "2026-12-26" });
    this.episodes = applyShowMerge(stored, merge).episodes;
    return Promise.resolve(showRefreshResult(stored, listed, merge));
  }
  close() {}
}

type Internals = {
  tickets: { count: () => Promise<number> };
  metadata: { details: (type: string, id: number, language: string) => Promise<{ item: TitleDetails }> };
};

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  started.length = 0;
});

/** A paired server whose library holds one running show. `me` answers `/auth/me`; `unprofiled` leaves the profile pick open. */
const setUp = (test: string, options: { me?: () => Response; tickets?: number; unprofiled?: boolean } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-show-checks-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const keyFile = path.join(dir, "library.key");
  fs.writeFileSync(keyFile, `${crypto.randomBytes(32).toString("base64")}\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "auth.json"), JSON.stringify({ token: "stored-token", email: "me@example.com", userId: "u1", apiUrl: API }));
  if (!options.unprofiled) fs.writeFileSync(path.join(dir, "profile.json"), JSON.stringify({ id: "main-id", name: "Main", prefix: "" }));

  const profiles = ["main-id", "kid-id"].map((id) => ({ id, name: id, avatar: 0, avatarId: "raccoon", createdAt: show.addedAt, isMain: id === "main-id", features: {} }));
  const me = options.me ?? (() => Response.json({ user: { id: "u1", uiLanguage: "fr" }, access: { state: "paid" } }));
  const server = { me };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (pathname === "/profiles") return Response.json({ profiles, maxProfiles: 5 });
    if (pathname === "/auth/me") return server.me();
    return Response.json({ exists: false });
  }) as typeof fetch;
  cleanups.push(() => {
    globalThis.fetch = realFetch;
  });

  const db = new FakeLibraryDb();
  vi.spyOn(LibraryDb, "open").mockImplementation(async () => db as unknown as LibraryDb);
  const logs: Array<{ message: string; meta?: Record<string, unknown> }> = [];
  const config = loadIntegrationConfig({ HEADLESS_STATE_DIR: dir, HEADLESS_LIBRARY_KEY_FILE: keyFile, HEADLESS_API_URL: API, HEADLESS_DEV_TICKET_KEY: "1" });
  const runtime = new IntegrationRuntime(config, (message, meta) => {
    logs.push({ message, meta });
    phase(test, `runtime: ${message}`, meta);
  });
  cleanups.push(() => runtime.stop());

  // The texts runner (LIB-LANG-02) asks through the same client, in Jellyfin's language and English: "fr" is ours.
  const lookups: string[] = [];
  const service = { answer: async () => ({ item: answer }) };
  const internals = runtime as unknown as Internals;
  internals.tickets.count = async () => options.tickets ?? 500;
  internals.metadata.details = async (type, id, language) => {
    lookups.push(`${type}:${id}:${language}`);
    return service.answer();
  };
  /** Opens the library and waits for a whole pass that began after start-up settled. */
  const run = async () => {
    phase(test, "start");
    await runtime.start();
    await pass();
  };
  const pass = async () => {
    // The first pass is on a 0 ms timer set while the library opened: this one runs after it.
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    await promise;
    const checks = started.at(-1);
    checks?.request();
    await checks?.idle();
    phase(test, "after the pass", { episodes: db.episodes.map((row) => row.name), events: db.events, lookups, shared: db.settings.get(SHOW_CHECKS_SETTING_KEY) ?? null });
  };
  const outcome = () => logs.filter((entry) => /\[show-refresh\] pass (done|put off)/.test(entry.message)).at(-1)?.meta;
  return { runtime, db, lookups, service, server, run, pass, outcome };
};

describe("LIB-SHOW-01 the sidecar looks for new episodes", () => {
  it("@req LIB-SHOW-01[badger-jellyfin] adds the new episode in the account's language, publishes it and shares the check", async () => {
    const { db, lookups, run } = setUp("jf-show-adds");
    await run();
    expect(lookups.filter((lookup) => lookup.endsWith(":fr"))).toEqual(["tv:42:fr"]);
    expect(db.episodes.map((row) => [row.episodeNumber, row.name])).toEqual([
      [1, "One"],
      [2, "Answered 2"],
    ]);
    expect(db.events.slice(db.events.indexOf("merge"))).toContain("flush");
    const shared = JSON.parse(db.settings.get(SHOW_CHECKS_SETTING_KEY)!) as { shows: Record<string, { status: string }> };
    expect(shared.shows["show-1"]?.status).toBe("Returning Series");
  });

  it("@req LIB-SHOW-01[badger-jellyfin] spends no lookup when another device checked the show today", async () => {
    const { db, lookups, run, outcome } = setUp("jf-show-shared");
    db.remote = () => {
      const check = { checkedAt: new Date().toISOString(), status: "Returning Series", nextEpisodeAirDate: null };
      db.settings.set(SHOW_CHECKS_SETTING_KEY, JSON.stringify({ v: 1, shows: { "show-1": check } }));
    };
    await run();
    expect(outcome()).toMatchObject({ due: 0, stoppedBecause: "done" });
    expect(lookups.filter((lookup) => lookup.endsWith(":fr"))).toEqual([]);
    expect(db.events).not.toContain("merge");
  });

  it("@req LIB-SHOW-01[badger-jellyfin] an old copy takes in what another device changed during the lookup before it merges", async () => {
    const { db, service, run } = setUp("jf-show-old-copy");
    service.answer = async () => {
      db.remote = () => {
        db.episodes = [episode(1, "Renamed on the phone")];
      };
      return { item: answer };
    };
    await run();
    expect(db.episodes.map((row) => row.name)).toEqual(["Renamed on the phone", "Answered 2"]);
  });

  it("@req LIB-SHOW-01[badger-jellyfin] writes nothing after a sign-out during the lookup", async () => {
    const { runtime, db, server, service, run } = setUp("jf-show-signout");
    service.answer = async () => {
      server.me = () => Response.json({ error: "unauthorized" }, { status: 401 });
      await runtime.signOut();
      return { item: answer };
    };
    await run();
    expect(db.events).not.toContain("merge");
    expect(db.settings.size).toBe(0);
  });

  it("@req LIB-SHOW-01[badger-jellyfin] looks nothing up while the server refuses changes or cannot be reached", async () => {
    const { db, lookups, run, outcome } = setUp("jf-show-refused");
    db.caughtUp = false;
    await run();
    expect(outcome()).toMatchObject({ due: 1, stoppedBecause: "behind" });
    expect(lookups.filter((lookup) => lookup.endsWith(":fr"))).toEqual([]);
    expect(db.events).not.toContain("merge");
  });

  it("@req LIB-SHOW-01[badger-jellyfin] keeps the last tickets for what the user asks", async () => {
    const { db, lookups, run, outcome } = setUp("jf-show-floor", { tickets: 100 });
    await run();
    expect(outcome()).toMatchObject({ stoppedBecause: "tickets" });
    expect(lookups).toEqual([]);
    expect(db.events).not.toContain("merge");
  });

  it("@req LIB-SHOW-01[badger-jellyfin] waits for the account's language, then checks", async () => {
    const { db, server, runtime, run, pass, outcome } = setUp("jf-show-language", { me: () => Response.json({ error: "down" }, { status: 503 }) });
    await run();
    expect(outcome()).toMatchObject({ stoppedBecause: "busy" });
    expect(db.events).not.toContain("merge");
    server.me = () => Response.json({ user: { id: "u1", uiLanguage: null }, access: { state: "paid" } });
    await (runtime as unknown as { refreshAccess: () => Promise<void> }).refreshAccess();
    await pass();
    expect(db.episodes).toHaveLength(2);
  });

  it("@req LIB-SHOW-01[badger-jellyfin] checks nothing while the owner has to pick a profile", async () => {
    const { db, lookups, run } = setUp("jf-show-profile", { unprofiled: true });
    await run();
    expect(lookups.filter((lookup) => lookup.endsWith(":fr"))).toEqual([]);
    expect(db.events).not.toContain("merge");
  });
});
