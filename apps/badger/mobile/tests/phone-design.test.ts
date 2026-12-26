/**
 * The Badger design on the phone: Home's hero and "See all" scopes (UX-PHONE-01), the title page's play label and
 * version chips (UX-PHONE-04), the website links of the empty library (UX-PHONE-03).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@space/mobile-shell/i18n", () => ({ translate: (k: string) => k }));
vi.mock("../src/lib/downloads/planner", () => ({ selectFileTracks: () => ({ audioTracks: [], subtitleTracks: [] }) }));

vi.mock("react-native", () => ({ Platform: { OS: "android", constants: {} } }));
vi.mock("@space/mobile-shell/logger", () => ({ scopeLogger: () => ({ info: () => undefined, warn: () => undefined, error: () => undefined }) }));
vi.mock("@space/mobile-shell/pairing", () => ({ createPairingCompletionDeps: () => ({}) }));
vi.mock("../src/lib/crypto", () => ({ decryptBase64ToBytes: () => new Uint8Array() }));
vi.mock("../src/lib/onboarding", () => ({ setLibraryKeyAcknowledged: async () => undefined, setStoredLibraryKey: async () => undefined }));

import { phoneDeviceName } from "../src/lib/phonePairing";
import { continueHeroProgress, phoneHomeLayout, seeAllTarget, unitDurationSeconds } from "../src/lib/phoneHome";
import i18next from "i18next";
import fr from "@space/mobile-shell/i18n/fr.json";
import en from "@space/mobile-shell/i18n/en.json";
import { HERO_FADE_STOPS, filmPlayLabelKey, filmRuntime, heroArtwork, versionChips } from "../src/lib/phoneDetails";
import { websiteUrl } from "@space/shared/websiteLinks";

const row = (id: string) => ({ id }) as never;
const started = (id: string, lastWatchedAt: string) => ({ id, type: "movie", hasFiles: true, progressPct: 30, lastWatchedAt }) as never;
const section = (type: string, libraries = ["movies", "tv"], genreType: "movie" | "tv" | null = null) =>
  ({ id: `section-${type}`, type, playlistId: null, genreId: null, genreType, libraries, styleId: 0 }) as never;

describe("phone Home", () => {
  /** @req UX-PHONE-01 @req UX-HOME-06 */
  it("the first continue-watching title becomes the hero and leaves its row; an emptied row is dropped", () => {
    console.info("[phone-home-hero] phase=start");
    const media = [started("a", "2026-03-01T00:00:00.000Z"), started("c", "2026-02-01T00:00:00.000Z")];
    const layout = phoneHomeLayout([media[0]!], [
      { id: "s1", section: section("continue"), items: [row("a")] } as never,
      { id: "s2", section: section("recent"), items: [row("b")] } as never,
    ]);
    console.info("[phone-home-hero] phase=layout", JSON.stringify(layout));
    expect(layout.hero).toMatchObject({ id: "a" });
    expect(layout.rails.map((r) => r.id)).toEqual(["s2"]);
    const kept = phoneHomeLayout(media, [{ id: "s1", section: section("continue"), items: [row("a"), row("c")] } as never]);
    expect(kept.rails[0]!.items).toEqual([{ id: "c" }]);
  });

  /** @req UX-PHONE-01 @req UX-PHONE-07 @req UX-HOME-06 */
  it("See all opens the matching Library scope, and Favorites and playlists the Playlists tab", () => {
    expect(seeAllTarget(section("recent", ["tv"]))).toEqual({ tab: "library", scope: "tv" });
    expect(seeAllTarget(section("genre", ["tv"], "tv"))).toEqual({ tab: "library", scope: "tv" });
    expect(seeAllTarget(section("favorites"))).toEqual({ tab: "playlists" });
    expect(seeAllTarget(section("playlist"))).toEqual({ tab: "playlists" });
    expect(seeAllTarget(section("unwatched", ["movies"]))).toEqual({ tab: "library", scope: "movies" });
    expect(seeAllTarget(section("recent"))).toEqual({ tab: "library", scope: "movies" });
  });
});

describe("phone Continue-watching hero", () => {
  const show = {
    type: "tv",
    files: [
      { id: "f1", season: 1, episode: 1 },
      { id: "f2", season: 1, episode: 2 },
    ],
    formats: [
      { fileId: "f1", durationSeconds: 1500 },
      { fileId: "f2", durationSeconds: 2700 },
    ],
  } as never;
  const e2 = { seasonNumber: 1, episodeNumber: 2 };

  /** @req UX-PHONE-01 */
  it("a show's card names the episode Resume plays and the minutes left from its saved position", () => {
    const resume = { progressPct: 90, positionSeconds: 2520, durationSeconds: 2700, updatedAt: "x" };
    expect(continueHeroProgress({ progressPct: 12 }, show, e2, resume)).toEqual({ episodeCode: "S1 E2", progressPct: 90, minutesLeft: 3 });
  });

  /** @req UX-PHONE-01 */
  it("reads only stored data, so the text is the same after a restart; percent only without any length", () => {
    const resume = { progressPct: 90, positionSeconds: 2520, durationSeconds: 2700, updatedAt: "x" };
    const first = continueHeroProgress({ progressPct: 12 }, show, e2, resume);
    expect(continueHeroProgress({ progressPct: 12 }, show, e2, { ...resume })).toEqual(first);
    // No saved length: the episode's own format length, not the whole show's longest.
    expect(unitDurationSeconds(show, { seasonNumber: 1, episodeNumber: 1 })).toBe(1500);
    expect(continueHeroProgress({ progressPct: 0 }, show, e2, { ...resume, durationSeconds: 0 }).minutesLeft).toBe(3);
    const film = { type: "movie", files: [{ id: "m" }], formats: [{ fileId: "m", durationSeconds: 6000 }] } as never;
    expect(continueHeroProgress({ progressPct: 50 }, film, null, null)).toEqual({ episodeCode: null, progressPct: 50, minutesLeft: 50 });
    expect(continueHeroProgress({ progressPct: 50 }, null, null, null).minutesLeft).toBeNull();
  });

  /** @req UX-PHONE-01 */
  it("says 1 min restante, 2 min restantes (plural rules)", async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: "fr", resources: { fr: { translation: fr }, en: { translation: en } } });
    expect(i18n.t("home.hero.minutesLeft", { count: 1 })).toBe("1 min restante");
    expect(i18n.t("home.hero.minutesLeft", { count: 2 })).toBe("2 min restantes");
    expect(i18n.t("tvShell.details.watchedLeft", { count: 1, percent: 99 })).toBe("99 % vu · 1 min restante");
    await i18n.changeLanguage("en");
    expect(i18n.t("home.hero.minutesLeft", { count: 1 })).toBe("1 min left");
  });
});

describe("phone title page", () => {
  /** @req UX-PHONE-04 */
  it("a film's Play button says Play, Resume or Play again", () => {
    expect(filmPlayLabelKey(0)).toBe("details.play");
    expect(filmPlayLabelKey(40)).toBe("details.resume");
    expect(filmPlayLabelKey(97)).toBe("details.playAgain");
  });

  /** @req UX-PHONE-04 */
  it("a film shows one chip per quality, the original first, and its runtime; a show none", () => {
    const film = {
      id: "m",
      type: "movie",
      files: [{ id: "f" }],
      formats: [
        { fileId: "f", quality: "1080p", codec: "h264", codecString: "avc1", isSource: false, durationSeconds: 9180 },
        { fileId: "f", quality: "2160p", codec: "hevc", codecString: "hvc1", isSource: true, durationSeconds: 9180 },
      ],
    } as never;
    expect(versionChips(film)).toEqual(["2160p", "1080p"]);
    expect(filmRuntime(film)).toEqual({ hours: 2, minutes: 33 });
    expect(versionChips({ ...(film as object), type: "tv" } as never)).toEqual([]);
  });

  /** @req UX-PHONE-04 */
  it("the edge-to-edge hero uses the poster, the backdrop only when there is no poster", () => {
    const poster = { path: "/p", source: { kind: "url", url: "poster.jpg" } } as const;
    const backdrop = { path: "/b", source: { kind: "url", url: "backdrop.jpg" } } as const;
    const none = { path: null, source: { kind: "none" } } as const;
    expect(heroArtwork(poster, backdrop, false)).toBe(poster);
    expect(heroArtwork(none, backdrop, false)).toBe(backdrop);
    expect(heroArtwork(none, none, false).source).toEqual({ kind: "none" });
    // A first poster still on its way: the backdrop stands in when it is here, else the wait shows.
    const pending = { path: "/p", source: { kind: "pending" } } as const;
    expect(heroArtwork(pending, backdrop, false)).toBe(backdrop);
    expect(heroArtwork(pending, none, false)).toBe(pending);
  });

  /** @req UX-WAIT-08[badger-mobile] */
  it("@bugfix @regression-proof once the poster was shown, a new one on its way or failing never lets the backdrop in", () => {
    const backdrop = { path: "/b", source: { kind: "url", url: "backdrop.jpg" } } as const;
    for (const kind of ["pending", "failed"] as const) {
      const poster = { path: "/new", source: { kind } } as const;
      expect(heroArtwork(poster, backdrop, true), kind).toBe(poster);
    }
    const removed = { path: null, source: { kind: "none" } } as const;
    expect(heroArtwork(removed, backdrop, true)).toBe(backdrop);
    expect(heroArtwork(removed, { path: "/b", source: { kind: "pending" } }, true)).toBe(removed);
  });

  /** @req UX-PHONE-04 */
  it("the hero fades out to see-through at its bottom edge, so it melts into the sky with no band", () => {
    console.log("hero fade stops", JSON.stringify(HERO_FADE_STOPS));
    expect(HERO_FADE_STOPS[0]).toEqual({ offset: 0, opacity: 1 });
    expect(HERO_FADE_STOPS.at(-1)).toEqual({ offset: 1, opacity: 0 });
    for (let i = 1; i < HERO_FADE_STOPS.length; i += 1) {
      expect(HERO_FADE_STOPS[i].offset).toBeGreaterThan(HERO_FADE_STOPS[i - 1].offset);
      expect(HERO_FADE_STOPS[i].opacity).toBeLessThanOrEqual(HERO_FADE_STOPS[i - 1].opacity);
    }
  });
});

describe("empty library links", () => {
  /** @req UX-PHONE-03 */
  it("point at the website in the app's language, English otherwise", () => {
    expect(websiteUrl("downloads", "fr")).toBe("https://spacebadger.io/fr/downloads");
    expect(websiteUrl("downloads", "es")).toBe("https://spacebadger.io/es/downloads");
    expect(websiteUrl("downloads", "pt")).toBe("https://spacebadger.io/en/downloads");
  });
});

describe("phone sign-in with a code", () => {
  /** @req UX-PHONE-05 @req ACCT-PAIR-01[badger-mobile] */
  it("the phone asks to be added as Badger on its model, so the approver sees which app asks", () => {
    expect(phoneDeviceName("Pixel 8")).toBe("Badger (Pixel 8)");
    expect(phoneDeviceName("  ")).toBe("Badger (phone)");
    expect(phoneDeviceName(null)).toBe("Badger (phone)");
  });
});
