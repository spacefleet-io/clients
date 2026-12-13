// @vitest-environment jsdom
/**
 * Spec INGS-SOURCE-04 in the real import window: a video whose timestamps are damaged is raised
 * at "Add to library" in ONE window listing those files with their re-encode time, offering
 * "Re-encode to fix" or "Don't import". Drives the real FileIngestionDialog drop path
 * (scanFiles → probeMedia → checkVideoTimestamps → the catalog match) and watches whether the add
 * went ahead through `getTitleDetailsForLibrary`, its first step.
 */
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import FileIngestionDialog from "../src/renderer/src/components/FileIngestionDialog";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = "[file-ingestion-broken-timestamps]";

vi.mock("@space/ui", async (importOriginal) => ({
  // The real exports the dialog grew since (ImportReviewPicker); the stubs below stay in charge of what they replace.
  ...(await importOriginal<Record<string, unknown>>()),
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) => {
    const { variant: _variant, size: _size, ...rest } = props;
    return <button {...rest}>{children}</button>;
  },
  Checkbox: ({
    checked,
    onCheckedChange,
    ...props
  }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "type"> & {
    onCheckedChange?: (checked: boolean) => void;
  }) => <input type="checkbox" checked={checked} onChange={(e) => onCheckedChange?.(e.target.checked)} {...props} />,
  Dialog: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div {...props}>{children}</div>,
  DialogDescription: ({ children, ...props }: React.HTMLAttributes<HTMLParagraphElement>) => <p {...props}>{children}</p>,
  DialogFooter: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  // The shared import review frame (REL-FAM-02), flattened like the Dialog pieces above.
  ImportReviewDialog: ({ children, title, open: _open, onOpenChange: _onOpenChange, ...props }: React.HTMLAttributes<HTMLDivElement> & { title?: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) => (
    <div {...props}>
      <div>{title}</div>
      {children}
    </div>
  ),
  ImportReviewBody: (props: React.HTMLAttributes<HTMLDivElement>) => <div {...props} />,
  ImportReviewList: (props: React.HTMLAttributes<HTMLDivElement>) => <div {...props} />,
  ImportReviewDetail: (props: React.HTMLAttributes<HTMLDivElement>) => <div {...props} />,
  ImportReviewFooter: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ImportReviewSummary: (props: React.HTMLAttributes<HTMLDivElement>) => <div {...props} />,
  ImportReviewActions: (props: React.HTMLAttributes<HTMLDivElement>) => <div {...props} />,
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  toast: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    // `{count}` and `{time}` stay visible, so the times the window shows can be read back.
    t: (key: string, vars?: Record<string, unknown>) =>
      typeof vars?.count === "number" ? `${key}:${vars.count}` : typeof vars?.time === "string" ? `${key}[${vars.time}]` : key,
    i18n: { language: "en" },
  }),
}));

const setUser = vi.fn();
vi.mock("../src/renderer/src/auth", () => ({
  useAuth: () => ({ token: "token", user: { id: "user-1" }, setUser }),
}));

vi.mock("../src/renderer/src/lib/useClientConfig", () => ({
  useClientConfig: () => ({
    enableCodecSelection: false,
    transcodeOutputs: [],
    trailerSource: { provider: "youtube", validated: true, invidiousUrl: "" },
    maxParallelExtractions: 2,
  }),
}));

vi.mock("../src/renderer/src/lib/libraryContext", () => ({
  useLibraryData: () => ({ media: [] }),
  useLibraryActions: () => ({
    getMediaDetails: () => null,
    getSharedSetting: () => null,
    addMediaFromCatalog: vi.fn(),
    addSubtitleTrackWithObject: vi.fn(),
  }),
}));

vi.mock("../src/renderer/src/components/MediaImage", () => ({
  default: ({ alt }: { alt?: string }) => <img alt={alt ?? ""} />,
}));


/** The first step of an add that went ahead. Rejecting stops it right there, harmlessly. */
const getTitleDetailsForLibrary = vi.fn();
vi.mock("../src/renderer/src/lib/metadata", () => ({
  getTitleDetails: vi.fn(),
  getTitleDetailsForLibrary: (...args: unknown[]) => getTitleDetailsForLibrary(...args),
  getTitleTrailersForLanguages: vi.fn().mockResolvedValue([]),
  localizeSearchResultForLibrary: vi.fn(async (_token: unknown, result: unknown) => result),
  searchTitles: vi.fn(async (_token: unknown, type: string, query: string) => ({
    results: [{ type, id: 1000 + query.length * 7 + query.charCodeAt(0), title: query, originalTitle: query, overview: "", year: 2020 }],
  })),
}));

const getAccountStorage = vi.fn();
const updateSubscription = vi.fn();
const getMe = vi.fn();
const getBillingStatus = vi.fn();
vi.mock("../src/renderer/src/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAccountStorage: (...args: unknown[]) => getAccountStorage(...args),
  updateSubscription: (...args: unknown[]) => updateSubscription(...args),
  getMe: (...args: unknown[]) => getMe(...args),
  getBillingStatus: (...args: unknown[]) => getBillingStatus(...args),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("../src/renderer/src/components/LoadingModalProvider", () => ({
  useLoadingModal: () => ({
    showLoading: vi.fn().mockReturnValue("loading-token"),
    hideLoading: vi.fn(),
  }),
}));

const probe = {
  video: { codec: "hevc", width: 1920, height: 960 },
  audio: { count: 1, languages: ["fr"] },
  subtitles: { count: 0, languages: [] },
  chapters: { count: 0 },
  durationSeconds: 3000,
  audioTracks: [{ index: 1, language: "fr", label: "Français", codec: "aac", channels: 2 }],
  subtitleTracks: [],
};

const LANTERN = "/videos/Lantern Harbor (2019).mkv";
const ORCHARD = "/videos/Quiet Orchard (2018).mkv";

type TimestampCheck = {
  damaged: boolean;
  collapsedRatio: number;
  durationSeconds: number | null;
  estimate: { videoSpeeds: number[]; audioSpeed: number | null; concurrency: number } | null;
};
const healthy: TimestampCheck = { damaged: false, collapsedRatio: 0, durationSeconds: 3000, estimate: null };
/** A damaged 3000 s file whose re-encode runs at `videoSpeeds[c - 1]` while c run at once; null = not measured. */
const damaged = (videoSpeeds: number[] | null): TimestampCheck => ({
  damaged: true,
  collapsedRatio: 0.8,
  durationSeconds: 3000,
  estimate: videoSpeeds === null ? null : { videoSpeeds, audioSpeed: null, concurrency: videoSpeeds.length },
});

let probeMedia: Mock<(path: string) => Promise<unknown>>;
let checks: Record<string, TimestampCheck>;
let checkVideoTimestamps: Mock<(path: string) => Promise<TimestampCheck>>;
let container: HTMLDivElement | null = null;
let root: Root | null = null;

const byTestId = <T extends HTMLElement = HTMLElement>(id: string) =>
  container?.querySelector<T>(`[data-testid="${id}"]`) ?? null;
const tsDialog = () => byTestId("import-broken-ts-dialog");
const addButton = () =>
  Array.from(container?.querySelectorAll<HTMLButtonElement>("button") ?? []).find((button) =>
    (button.textContent ?? "").includes("ingestion.ui.addToLibrary"),
  ) ?? null;

const dump = (label: string) => {
  try {
    console.error(`=== ${P}:${label} ===`);
    console.error(`checkVideoTimestamps calls=${JSON.stringify(checkVideoTimestamps.mock.calls)}`);
    console.error(`getTitleDetailsForLibrary calls=${JSON.stringify(getTitleDetailsForLibrary.mock.calls.map((call) => call.slice(1)))}`);
    console.error(`add button=${addButton() ? (addButton()!.disabled ? "disabled" : "enabled") : "missing"}`);
    console.error(`dialog text:\n${container?.textContent ?? "(no container)"}`);
  } catch (err) {
    console.error(`(dump failed: ${err instanceof Error ? err.message : String(err)})`);
  }
};

const flush = async (rounds = 5) => {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 0);
      await promise;
    });
  }
};

const click = async (el: HTMLElement | null, label: string) => {
  if (!el) {
    dump(`missing-${label}`);
    throw new Error(`${P}: nothing to click for ${label}`);
  }
  console.info(`${P}:click ${label}`);
  await act(async () => {
    el.click();
  });
  await flush();
};

const waitForTimestampWindow = async (label: string) => {
  try {
    await vi.waitFor(
      async () => {
        await flush(1);
        expect(tsDialog()).not.toBeNull();
      },
      { timeout: 5_000 },
    );
  } catch (err) {
    dump(`no-window-${label}`);
    throw err;
  }
  console.info(`${P}:window ${label} text=${tsDialog()?.textContent}`);
};

/** Drops `paths`, waits for them to be probed, checked and matched, and returns once Add is clickable. */
const dropAndWaitForAdd = async (paths: string[]) => {
  console.info(`${P}:drop paths=${JSON.stringify(paths)}`);
  await act(async () => {
    root?.render(<FileIngestionDialog open paths={paths} pathsNonce={1} onOpenChange={vi.fn()} />);
  });
  try {
    await vi.waitFor(() => expect(checkVideoTimestamps).toHaveBeenCalledTimes(paths.length), { timeout: 5_000 });
    await flush();
    await vi.waitFor(() => expect(addButton()?.disabled).toBe(false), { timeout: 5_000 });
    await flush();
  } catch (err) {
    dump("drop");
    throw err;
  }
  console.info(`${P}:ready add=enabled`);
};

/** the catalog ids of the movies whose add went ahead (getTitleDetailsForLibrary's 3rd argument). */
const addedIds = () => getTitleDetailsForLibrary.mock.calls.map((call) => call[2]);
/** The id the mocked the catalog search gives a title. */
const catalogIdOf = (title: string) => 1000 + title.length * 7 + title.charCodeAt(0);

beforeEach(() => {
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  // Unlimited storage: the quota window stays out of these tests (INGS-QUOTA-01 checks at every Add).
  getAccountStorage.mockReset().mockResolvedValue({
    plan: "unlimited",
    storageAddonCount: 0,
    limitBytes: null,
    usedBytes: 0,
    reservedBytes: 0,
    usageRatio: 0,
    warningLevel: "ok",
    apps: [],
    lastReconciledAt: null,
  });
  updateSubscription.mockReset();
  getMe.mockReset().mockResolvedValue({ user: { id: "user-1", access: null }, access: null });
  getBillingStatus
    .mockReset()
    .mockResolvedValue({ provider: "standin", checkoutAllowed: false, checkoutBlockedReason: "billing_provider_standin", subscription: null });
  setUser.mockReset();
  getTitleDetailsForLibrary.mockReset();
  getTitleDetailsForLibrary.mockRejectedValue(new Error("stop-after-gate"));
  checks = {};
  probeMedia = vi.fn(async (path: string) => {
    console.info(`${P}:probeMedia(${path})`);
    return probe;
  });
  checkVideoTimestamps = vi.fn(async (path: string) => {
    const result = checks[path] ?? healthy;
    console.info(`${P}:checkVideoTimestamps(${path}) damaged=${result.damaged}`);
    return result;
  });
  Object.assign(window, {
    sf: {
      scanFiles: vi.fn(async (paths: string[]) =>
        paths.map((path) => ({ path, name: path.split("/").pop() ?? path, size: 1024 ** 3, kind: "video" as const })),
      ),
      probeMedia,
      checkVideoTimestamps,
    },
  });
});

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  window.localStorage.clear();
});

describe("FileIngestionDialog — damaged video timestamps on Add", () => {
  it("@req INGS-SOURCE-04 healthy files go straight ahead, no window", async () => {
    await dropAndWaitForAdd([LANTERN]);
    await click(addButton(), "add");
    if (tsDialog() || getTitleDetailsForLibrary.mock.calls.length !== 1) dump("healthy");
    expect(tsDialog()).toBeNull();
    expect(addedIds()).toEqual([catalogIdOf("Lantern Harbor")]);
  });

  it("@req INGS-SOURCE-04 a damaged file opens one window with its re-encode time instead of the import", async () => {
    checks[LANTERN] = damaged([2]);
    await dropAndWaitForAdd([LANTERN]);
    await click(addButton(), "add");
    expect(getTitleDetailsForLibrary).not.toHaveBeenCalled();
    expect(addButton()?.disabled).toBe(true);
    await waitForTimestampWindow("single");
    const items = Array.from(container?.querySelectorAll('[data-testid="import-broken-ts-item"]') ?? []);
    console.info(`${P}:single items=${JSON.stringify(items.map((item) => item.textContent))}`);
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain("Lantern Harbor (2019).mkv");
    // 3000 s at 2x → 25 minutes, wrapped in "about".
    expect(items[0]?.textContent).toContain("ingestion.brokenTimestamps.about[ingestion.brokenTimestamps.minutes:25]");
    expect(byTestId("import-broken-ts-reencode")?.textContent).toBe("ingestion.brokenTimestamps.reencode");
    expect(byTestId("import-broken-ts-drop")?.textContent).toBe("ingestion.brokenTimestamps.drop");
    expect(byTestId("import-broken-ts-total")).not.toBeNull();
  });

  it("@req INGS-SOURCE-04 times are those of the encodes running together, and the total is the wall time, not the sum", async () => {
    // Alone an encode runs at 2x; two at once (the source lane cap here) run at 1x each.
    checks[LANTERN] = damaged([2, 1]);
    checks[ORCHARD] = damaged([2, 1]);
    await dropAndWaitForAdd([LANTERN, ORCHARD]);
    expect(checkVideoTimestamps).toHaveBeenCalledWith(LANTERN, { sourceLaneCap: 2 });
    await click(addButton(), "add");
    await waitForTimestampWindow("parallel");
    const items = Array.from(container?.querySelectorAll('[data-testid="import-broken-ts-item"]') ?? []).map((item) => item.textContent);
    const total = byTestId("import-broken-ts-total")?.textContent;
    console.info(`${P}:parallel items=${JSON.stringify(items)} total=${total}`);
    // Both run together at 1x: 3000 s = 50 min each (25 min would be the solo speed)…
    expect(items).toHaveLength(2);
    for (const item of items) expect(item).toContain("ingestion.brokenTimestamps.minutes:50]");
    // …and side by side, so the import takes 50 min, not 1 h 40.
    expect(total).toBe("ingestion.brokenTimestamps.total[ingestion.brokenTimestamps.about[ingestion.brokenTimestamps.minutes:50]]");
  });

  it("@req INGS-SOURCE-04 Re-encode to fix carries the whole import on", async () => {
    checks[LANTERN] = damaged([2]);
    await dropAndWaitForAdd([LANTERN, ORCHARD]);
    await click(addButton(), "add");
    await waitForTimestampWindow("reencode");
    expect(container?.querySelectorAll('[data-testid="import-broken-ts-item"]')).toHaveLength(1);
    await click(byTestId("import-broken-ts-reencode"), "re-encode");
    await vi.waitFor(() => expect(getTitleDetailsForLibrary).toHaveBeenCalled(), { timeout: 5_000 }).catch((err) => {
      dump("reencode");
      throw err;
    });
    console.info(`${P}:reencode added=${JSON.stringify(addedIds())}`);
    expect(tsDialog()).toBeNull();
    await vi.waitFor(() => expect(addedIds()).toEqual([catalogIdOf("Lantern Harbor"), catalogIdOf("Quiet Orchard")]));
  });

  it("@req INGS-SOURCE-04 Don't import leaves the damaged files out and imports the others", async () => {
    checks[LANTERN] = damaged(null);
    await dropAndWaitForAdd([LANTERN, ORCHARD]);
    await click(addButton(), "add");
    await waitForTimestampWindow("drop");
    // No measured time: the row says so, and there is no total.
    expect(byTestId("import-broken-ts-item")?.textContent).toContain("ingestion.brokenTimestamps.timeUnknown");
    expect(byTestId("import-broken-ts-total")).toBeNull();
    await click(byTestId("import-broken-ts-drop"), "don't import");
    await vi.waitFor(() => expect(getTitleDetailsForLibrary).toHaveBeenCalled(), { timeout: 5_000 }).catch((err) => {
      dump("drop");
      throw err;
    });
    console.info(`${P}:drop added=${JSON.stringify(addedIds())}`);
    expect(tsDialog()).toBeNull();
    expect(addedIds()).toEqual([catalogIdOf("Quiet Orchard")]);
  });
});
