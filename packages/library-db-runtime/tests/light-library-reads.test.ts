/**
 * @test-id LIB-LIGHT-READS-001
 * @level integration (bun:sqlite, full LibraryDb)
 * @req LIB-LOAD-02[runtime]
 *
 * The desktop loads the library's lists, a title's details without segment lists, and segment lists only to play.
 * Leaving the lists out must not lose which tracks can play (`playableTrackIds`), for a title's own files and for
 * files that play from a shared template, and must not depend on the size of the library.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  mediaTemplateAudioChunks,
  mediaTemplateAudioTracks,
  mediaTemplateFormatChunks,
  mediaTemplateFormats,
  mediaTemplateSubtitles,
} from "@space/library-db-definition/schema";
import { LibraryDb } from "../src/libraryDb";

const SUITE = "light-library-reads";
const log = (label: string, data?: unknown) =>
  console.info(`[${SUITE}:${label}]${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

let root = "";
let db: LibraryDb;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "sf-light-reads-"));
  process.env.SF_USER_DATA_PATH = root;
  db = await LibraryDb.openLocal("token", "key");
  db.setSyncEnabled(false);
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const addMovie = (id: number, title: string) =>
  db.addMediaFromCatalog({
    id,
    type: "movie",
    title,
    originalTitle: null,
    originalLanguage: "en",
    overview: `${title} overview`,
    year: "2026",
    posterPath: null,
    backdropPath: null,
    genres: [],
    cast: [{ personId: id * 10, name: `Actor of ${title}`, role: "Lead", order: 0, profilePath: null }],
    crew: [
      { personId: id * 10 + 1, name: `Director of ${title}`, job: "Director", department: "Directing", profilePath: null },
      { personId: id * 10 + 2, name: `Writer of ${title}`, job: "Writer", department: "Writing", profilePath: null },
    ],
    trailers: [],
    seasons: [],
    episodes: [],
    totalEpisodes: null,
  });

const chunks = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({ key: `${prefix}/seg-${index}`, sizeBytes: 1000, startSeconds: index * 4 }));

const addFile = async (mediaId: string, prefix: string, segments: number) => {
  const fileId = await db.linkFileToMedia(mediaId, `${prefix}.mkv`, null, null);
  const formatId = await db.addMediaFormat(mediaId, fileId, "1080p", "h264", 100, chunks(`${prefix}/v`, segments), 4000, {
    initKey: `${prefix}/v/init`,
    durationSeconds: 60,
    totalSize: 1000,
    isSource: true,
  });
  // A format whose segments never arrived: listed, but nothing can play from it.
  await db.addMediaFormat(mediaId, fileId, "720p", "h264", 50, [], 2000, { initKey: `${prefix}/v720/init` });
  await db.addAudioTrackWithChunks({
    mediaId,
    fileId,
    season: null,
    episode: null,
    language: "fr",
    label: "French",
    codec: "aac",
    initKey: `${prefix}/a/init`,
    initSize: 10,
    durationSeconds: 60,
    totalSize: 1000,
    chunks: chunks(`${prefix}/a`, segments),
  });
  return { fileId, formatId: String(formatId) };
};

/** One template with a 2160p format and a German track that have segments, a 480p format that has none, one subtitle. */
const addTemplate = () => {
  // Templates are written by a sync from another device only; the test writes the same rows.
  const templates = Reflect.get(db, "templates") as { insert: (table: unknown) => { values: (rows: unknown) => { run: () => void } } };
  const insert = (table: unknown, rows: unknown) => templates.insert(table).values(rows).run();
  const createdAt = "2026-01-01T00:00:00.000Z";
  insert(mediaTemplateFormats, [
    { id: "tf-2160", templateId: "tpl", quality: "2160p", codec: "hevc", initKey: "tpl/v/init", sizeMb: 200 },
    { id: "tf-480", templateId: "tpl", quality: "480p", codec: "h264", initKey: "tpl/v480/init", sizeMb: 20 },
  ]);
  insert(mediaTemplateFormatChunks, [{ id: "tfc", formatId: "tf-2160", chunkKey: "tpl/v/seg-0", orderIndex: 0, sizeBytes: 10, startSeconds: 0 }]);
  insert(mediaTemplateAudioTracks, [
    { id: "ta-de", templateId: "tpl", language: "de", label: "German", source: "embedded", initKey: "tpl/a/init", createdAt },
  ]);
  insert(mediaTemplateAudioChunks, [{ id: "tac", trackId: "ta-de", chunkKey: "tpl/a/seg-0", orderIndex: 0, sizeBytes: 10, startSeconds: 0 }]);
  insert(mediaTemplateSubtitles, [
    { id: "ts-es", templateId: "tpl", language: "es", label: "Spanish", objectKey: "tpl/s/es", source: "embedded", createdAt },
  ]);
};

/** Details with every segment list emptied: what a read without lists must equal, apart from `playableTrackIds`. */
const withoutLists = (details: NonNullable<ReturnType<LibraryDb["getMediaDetails"]>>) => ({
  ...details,
  formats: details.formats.map((format) => ({ ...format, chunks: [] })),
  audioTracks: details.audioTracks.map((track) => ({ ...track, chunks: [] })),
});
const tracksWithLists = (details: NonNullable<ReturnType<LibraryDb["getMediaDetails"]>>) =>
  [...details.formats, ...details.audioTracks].filter((track) => track.chunks.length > 0).map((track) => track.id);

describe("reading a title without its segment lists", () => {
  it("gives the same details and names exactly the tracks that can play, own files and template files alike", async () => {
    const mediaId = await addMovie(1, "Metropolis");
    const { formatId } = await addFile(mediaId, "metropolis", 3);
    const templateFile = await db.linkFileToMedia(mediaId, "metropolis-shared.mkv", null, null, { newEdition: { name: "Shared", durationSeconds: 60 } });
    addTemplate();
    await db.setMediaFileTemplate(String(templateFile), "tpl");

    const full = db.getMediaDetails(mediaId)!;
    const light = db.getMediaDetails(mediaId, { chunks: false })!;
    const { playableTrackIds, ...lightDetails } = light;
    log("tracks", { playableTrackIds, withLists: tracksWithLists(full), formats: full.formats.map((format) => format.quality) });

    expect(full.formats.map((format) => format.quality).sort()).toEqual(["1080p", "2160p", "480p", "720p"]);
    expect(tracksWithLists(full)).toContain(formatId);
    expect(tracksWithLists(full)).toHaveLength(4);
    expect([...(playableTrackIds ?? [])].sort()).toEqual(tracksWithLists(full).sort());
    expect(lightDetails).toEqual(withoutLists(full));
    expect(full.playableTrackIds).toBeUndefined();
    // Two reads of an unchanged title are equal, so a refresh does not make an open page or the player start over.
    await Bun.sleep(5);
    expect(db.getMediaDetails(mediaId, { chunks: false })).toEqual(light);
  });
});

describe("listTitleFacts", () => {
  it("gives each title its cast, directors, qualities and languages, template files included", async () => {
    const own = await addMovie(1, "Metropolis");
    await addFile(own, "metropolis", 1);
    const shared = await addMovie(2, "Nosferatu");
    const sharedFile = await db.linkFileToMedia(shared, "nosferatu.mkv", null, null);
    addTemplate();
    await db.setMediaFileTemplate(String(sharedFile), "tpl");

    const facts = Object.fromEntries(db.listTitleFacts().map(({ mediaId, ...rest }) => [mediaId, rest]));
    log("facts", facts);
    expect(facts[own]).toEqual({
      cast: ["Actor of Metropolis"],
      directors: ["Director of Metropolis"],
      qualities: expect.arrayContaining(["1080p", "720p"]),
      audioLanguages: ["fr"],
      subtitleLanguages: [],
    });
    expect(facts[shared]).toEqual({
      cast: ["Actor of Nosferatu"],
      directors: ["Director of Nosferatu"],
      qualities: expect.arrayContaining(["2160p", "480p"]),
      audioLanguages: ["de"],
      subtitleLanguages: ["es"],
    });
  });
});

describe("the library's lists", () => {
  it("hold no details, and longer films do not make them larger", async () => {
    // Every size below grows with the number of films, so a few prove it: 40 took over 5 s on a busy runner (run 95309).
    const films = 8;
    const ids: string[] = [];
    for (let index = 0; index < films; index += 1) ids.push(await addMovie(100 + index, `Film ${index}`));
    const empty = JSON.stringify(db.getSnapshotDelta([])).length;
    for (const [index, id] of ids.entries()) await addFile(id, `film-${index}`, 60);
    const snapshot = db.getSnapshotDelta([]);
    const lists = JSON.stringify(snapshot).length;
    const full = JSON.stringify(db.getSnapshot()).length;
    log("sizes", { titles: ids.length, empty, lists, full });

    expect(snapshot.media).toHaveLength(films);
    expect(snapshot.mediaDetails).toEqual([]);
    // Films of 120 segments each add nothing but the "has files" marks.
    expect(lists - empty).toBeLessThan(films * 10);
    expect(full).toBeGreaterThan(lists * 10);
  });
});
