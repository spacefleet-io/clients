// @vitest-environment jsdom
/**
 * @req MPV-PREV-07 @req UX-JOBS-02 @req UX-JOBS-03
 * @bugfix @regression-proof
 *
 * Chris 2026-12-12 (chat, jobs panel): the "Making seek-bar previews" job of Love Actually showed as a second card
 * below every import, not inside the film's card; and the panel opened with title cards and episodes already open.
 * A title's skip-detection and preview jobs sit inside its import card when there is one (one card per title), and
 * every card and episode starts closed: only a click opens one.
 */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaRow } from "@space/shared/libraryTypes";
import type { SkipCatchUpStatus } from "../src/renderer/src/lib/skipCatchUp";
import type { LabJobGroup } from "../src/renderer/src/components/labQueueGroups";
import type { LabJob } from "../src/renderer/src/lib/labJobs";
import View from "../src/renderer/src/components/TopNavJobsSidebarContent";
import en from "../src/renderer/src/i18n/en.json";
import fr from "../src/renderer/src/i18n/fr.json";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "jobs-panel-title-card";

vi.mock("@space/desktop-shell/components", async () => ({
  ...(await vi.importActual<object>("@space/desktop-shell/desktop-job-card")),
  AnimatedDismissRow: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  DesktopJobsFilterBar: ({ trailing }: { trailing?: React.ReactNode }) => <div>{trailing}</div>,
  DesktopJobsEmpty: () => <div data-testid="jobs-empty" />,
  useStaggeredDismiss: () => ({ dismissing: new Set<string>(), scheduleDismiss: (_id: string, action: () => void) => action() }),
}));

vi.mock("lucide-react", () => ({
  ChevronDown: () => <span />,
  ChevronRight: () => <span />,
  Trash2: () => <span />,
  X: () => <span />,
}));

const { cancelJob, cancelByGroup, dismissJob, importGroups } = vi.hoisted(() => ({
  cancelJob: vi.fn(),
  cancelByGroup: vi.fn(),
  dismissJob: vi.fn(),
  importGroups: { current: [] as unknown[] },
}));

vi.mock("../src/renderer/src/components/MediaImage", () => ({ default: () => <div /> }));
vi.mock("../src/renderer/src/lib/useClientConfig", () => ({
  useClientConfig: () => ({ enableCodecSelection: false, runtimeEngineV2Enabled: true }),
}));

const media = [
  { id: "love", title: "Love Actually", type: "movie", posterPath: null },
  { id: "b99", title: "Brooklyn Nine-Nine", type: "tv", posterPath: null },
  { id: "coco", title: "Coco", type: "movie", posterPath: null },
] as unknown as MediaRow[];

vi.mock("../src/renderer/src/lib/libraryContext", () => ({ useOptionalLibraryData: () => ({ media }) }));

vi.mock("../src/renderer/src/lib/runtimeIngestJobs", () => ({
  useRuntimeIngestJobs: () => ({ jobs: [], groups: importGroups.current, loading: false, error: null }),
  useRuntimeIngestActions: () => ({ cancelJob, cancelByGroup, dismissJob, retryJob: vi.fn(), submitSources: vi.fn() }),
  findStaleOrphanGroupIds: () => [],
  pickMostActiveJob: (jobs: Array<{ status: string }>) =>
    jobs.find((j) => j.status === "transcoding" || j.status === "uploading") ??
    jobs.find((j) => !["done", "cancelled", "failed"].includes(j.status)) ??
    jobs[0] ??
    null,
}));

const job = (over: Partial<LabJob> & Pick<LabJob, "id" | "status">): LabJob =>
  ({ filename: "file.mkv", progress: 0, createdAt: "2026-12-12T10:00:00Z", jobType: "transcode", ...over }) as LabJob;

const group = (over: Partial<LabJobGroup> & Pick<LabJobGroup, "id" | "title" | "jobs" | "status">): LabJobGroup => ({
  posterPath: null,
  progress: 0,
  uploadSpeedMbps: 0,
  ...over,
});

/** Love Actually, as in Chris's screenshot: the import is done, its seek-bar previews wait in line. */
const loveImport = group({
  // The import card's id is the runtime's group id, not the media id: the match goes through the jobs' media.
  id: "grp-love",
  title: "Love Actually",
  type: "movie",
  status: "done",
  jobs: [
    job({ id: "love-src", jobType: "source", status: "done", filename: "Love.Actually.2003.mkv", matchedMediaId: "love" }),
    job({ id: "love-360", status: "done", filename: "Love.Actually.2003.mkv", matchedMediaId: "love" }),
  ],
});

/** Brooklyn Nine-Nine: two episodes imported, E1 done, E2 still transcoding. */
const b99Import = group({
  id: "grp-b99",
  title: "Brooklyn Nine-Nine",
  type: "tv",
  status: "transcoding",
  jobs: [
    job({ id: "b1-src", jobType: "source", status: "done", filename: "B99 - S01E01.mkv", detectedSeason: 1, detectedEpisode: 1, matchedMediaId: "b99" }),
    job({ id: "b1-360", status: "done", filename: "B99 - S01E01.mkv", matchedMediaId: "b99" }),
    job({ id: "b2-src", jobType: "source", status: "done", filename: "B99 - S01E02.mkv", detectedSeason: 1, detectedEpisode: 2, matchedMediaId: "b99" }),
    job({ id: "b2-360", status: "transcoding", progress: 40, filename: "B99 - S01E02.mkv", matchedMediaId: "b99" }),
  ],
});

type Video = SkipCatchUpStatus["videos"][number];
const video = (formatId: string, mediaId: string, episode: number | null, status: Video["status"]): Video => ({
  formatId,
  mediaId,
  season: episode === null ? null : 1,
  episode,
  status,
  result: status === "done" ? "found_both" : null,
  failedStep: status === "failed" ? "download" : null,
  retryAt: null,
});

const catchUp = (videos: Video[]): SkipCatchUpStatus => ({
  state: "running",
  retryAt: null,
  handled: 0,
  total: videos.length,
  current: null,
  failed: [],
  cancelled: [],
  videos,
  finishedAt: null,
});

let current: SkipCatchUpStatus = catchUp([]);
const getStatus = vi.fn(async () => current);
const setVideo = vi.fn(async (_formatId: string, _action: "cancel" | "dismiss") => true);

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const render = async (lng: "en" | "fr" = "en") => {
  Object.assign(window, {
    sf: { skipCatchUp: { getStatus, retry: vi.fn(async () => true), setVideo }, runtimeJobs: { availability: async () => ({ jobs: [], keptBytesTotal: 0 }) } },
  });
  const i18n = createInstance();
  await i18n.init({ lng, fallbackLng: "en", resources: { en: { translation: en }, fr: { translation: fr } }, interpolation: { escapeValue: false } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <I18nextProvider i18n={i18n}>
        <View />
      </I18nextProvider>,
    ),
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

const click = async (el: Element | null | undefined) => {
  await act(async () => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};
const headers = () => [...(container?.querySelectorAll<HTMLElement>('[role="button"]') ?? [])];
const isEpisode = (el: HTMLElement) => /^S\d\dE\d\d$/.test(el.querySelector("span.truncate")?.textContent ?? "");
const episodes = () => headers().filter(isEpisode);
const cardsTitled = (title: string) => headers().filter((el) => !isEpisode(el) && el.textContent?.includes(title));
const heading = (title: string) => headers().find((el) => el.querySelector("span.truncate")?.textContent === title) ?? null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  current = catchUp([]);
  importGroups.current = [];
  for (const fn of [getStatus, setVideo, cancelJob, cancelByGroup, dismissJob]) fn.mockClear();
  Reflect.deleteProperty(window, "sf");
});

describe("one card per title, every card closed at first (Chris 2026-12-12)", () => {
  it("@bugfix @req MPV-PREV-07 a film's seek-bar previews sit inside its import card, not in a second card (EN + FR)", async () => {
    importGroups.current = [loveImport];
    current = catchUp([video("love-f", "love", null, "queued"), video("coco", "coco", null, "queued")]);
    await render("fr");
    const love = cardsTitled("Love Actually");
    console.info(`[${SUITE}:film] cards=${JSON.stringify(headers().map((h) => h.textContent))}`);
    expect(love).toHaveLength(1);
    // A title with no import keeps its own card.
    expect(cardsTitled("Coco")).toHaveLength(1);
    // The import's two jobs and the preview job: three jobs on one card.
    expect(love[0]!.textContent).toContain("3 tâches");
    await click(love[0]);
    const text = container?.textContent ?? "";
    console.info(`[${SUITE}:film:open] ${text.slice(0, 500)}`);
    expect(text).toContain("Création des aperçus de la barre de lecture");
    expect(text).toContain("Love.Actually.2003.mkv");
  });

  it("@bugfix @req MPV-PREV-07 a show's intro and credits jobs sit in the episode they belong to", async () => {
    importGroups.current = [b99Import];
    current = catchUp([video("f1", "b99", 1, "queued"), video("f2", "b99", 2, "queued"), video("f3", "b99", 3, "done")]);
    await render("en");
    const b99 = cardsTitled("Brooklyn Nine-Nine");
    expect(b99).toHaveLength(1);
    await click(b99[0]);
    const titles = episodes().map((h) => h.querySelector("span.truncate")?.textContent);
    console.info(`[${SUITE}:tv] buckets=${JSON.stringify(titles)}`);
    // E1 and E2 hold their import jobs and their skip job; E3 was never imported here, so it has its own heading.
    expect(titles).toEqual(["S01E01", "S01E02", "S01E03"]);
    expect(heading("S01E01")?.textContent).toContain("3 jobs");
    await click(heading("S01E02"));
    const text = container?.textContent ?? "";
    expect(text).toContain("B99 - S01E02.mkv");
    expect(text).toContain("Finding intro and credits");
  });

  it("@bugfix @req UX-JOBS-02 @req UX-JOBS-03 every card and every episode starts closed: running, failed, waiting or cancelled", async () => {
    importGroups.current = [
      b99Import,
      group({ id: "grp-love", title: "Love Actually", type: "movie", status: "failed", jobs: [job({ id: "love-360", status: "failed", matchedMediaId: "love" })] }),
    ];
    current = catchUp([video("c1", "coco", null, "failed"), video("f1", "b99", 1, "cancelled"), video("f2", "b99", 2, "running")]);
    await render("en");
    const cards = headers().filter((h) => !isEpisode(h));
    console.info(`[${SUITE}:closed] ${JSON.stringify(cards.map((c) => [c.textContent?.slice(0, 40), c.getAttribute("aria-expanded")]))}`);
    expect(cards).toHaveLength(3);
    expect(cards.every((c) => c.getAttribute("aria-expanded") === "false")).toBe(true);
    // Nothing of a card's body renders: no row, no failed detail.
    expect(container?.querySelector('[data-testid^="failed-job-detail-"]')).toBeNull();
    // Opened by hand, the show's episodes are closed too.
    await click(cardsTitled("Brooklyn Nine-Nine")[0]);
    const buckets = episodes();
    expect(buckets.length).toBe(2);
    expect(buckets.every((b) => b.getAttribute("aria-expanded") === "false")).toBe(true);
    expect(container?.querySelector('button[aria-label="Cancel"]')).toBeNull();
    // One click opens an episode; a second one closes it.
    await click(heading("S01E02"));
    expect(container?.querySelectorAll('button[aria-label="Cancel"]').length).toBeGreaterThan(0);
    await click(heading("S01E02"));
    expect(container?.querySelector('button[aria-label="Cancel"]')).toBeNull();
  });

  it("@bugfix @req MPV-PREV-07 on one card, each job's buttons reach its own queue, and Cancel all stops both", async () => {
    importGroups.current = [
      group({
        id: "grp-love",
        title: "Love Actually",
        type: "movie",
        status: "transcoding",
        jobs: [job({ id: "love-360", status: "transcoding", progress: 30, filename: "Love.Actually.2003.mkv", matchedMediaId: "love" })],
      }),
    ];
    current = catchUp([video("love-f", "love", null, "queued")]);
    await render("en");
    const love = cardsTitled("Love Actually")[0]!;
    await click(love);
    const cancels = [...(container?.querySelectorAll('button[aria-label="Cancel"]') ?? [])];
    expect(cancels).toHaveLength(2);
    await click(cancels[0]);
    await click(cancels[1]);
    console.info(`[${SUITE}:route] cancelJob=${JSON.stringify(cancelJob.mock.calls)} setVideo=${JSON.stringify(setVideo.mock.calls)}`);
    expect(cancelJob).toHaveBeenCalledWith("love-360");
    expect(setVideo).toHaveBeenCalledWith("love-f", "cancel");
    expect(cancelJob).not.toHaveBeenCalledWith(expect.stringContaining("skip-detect:"));

    cancelJob.mockClear();
    setVideo.mockClear();
    const all = container?.querySelector('button[aria-label="Cancel all"]');
    expect(all).not.toBeNull();
    await click(all);
    console.info(`[${SUITE}:bulk] cancelByGroup=${JSON.stringify(cancelByGroup.mock.calls)} setVideo=${JSON.stringify(setVideo.mock.calls)}`);
    expect(cancelByGroup).toHaveBeenCalledWith("grp-love", "group-bulk-action");
    expect(setVideo).toHaveBeenCalledWith("love-f", "cancel");
  });

  it("@bugfix @req MPV-PREV-07 a done import with done previews removes both from the history in one click", async () => {
    importGroups.current = [loveImport];
    current = catchUp([video("love-f", "love", null, "done")]);
    await render("en");
    const all = container?.querySelector('button[aria-label="Remove all from history"]');
    expect(all).not.toBeNull();
    await click(all);
    console.info(`[${SUITE}:remove] dismissJob=${JSON.stringify(dismissJob.mock.calls)} setVideo=${JSON.stringify(setVideo.mock.calls)}`);
    expect(dismissJob.mock.calls.map(([id]) => id).sort()).toEqual(["love-360", "love-src"]);
    expect(setVideo).toHaveBeenCalledWith("love-f", "dismiss");
  });
});
