// @vitest-environment jsdom
/**
 * Spec INGS-QUAL-06 in the real import window: on a plan without videos above 1080p, "Add to library" opens the upgrade
 * window with the 1080p version of the same file as the other way on, and that answer sends the 1080p version. Drives the
 * real FileIngestionDialog drop path and reads what is submitted.
 */
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FileIngestionDialog from "../src/renderer/src/components/FileIngestionDialog";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = "[file-ingestion-above-1080p]";
const GIB = 1024 ** 3;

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
  toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn() }),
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
    maxParallelTranscodes: 3,
  }),
}));

vi.mock("../src/renderer/src/lib/libraryContext", () => ({
  useLibraryData: () => ({ media: [] }),
  useLibraryActions: () => ({
    getMediaDetails: () => null,
    getSharedSetting: () => null,
    addMediaFromCatalog: vi.fn(async () => "media-1"),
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

const LANTERN = "/videos/Lantern Harbor (2019).mkv";
const LANTERN_HD = "/videos/hd/Lantern Harbor (2019).mkv";
const probeOf = (width: number, height: number) => ({
  video: { codec: "hevc", width, height },
  audio: { count: 1, languages: ["fr"] },
  subtitles: { count: 0, languages: [] },
  chapters: { count: 0 },
  durationSeconds: 3000,
  audioTracks: [{ index: 1, language: "fr", label: "Français", codec: "aac", channels: 2 }],
  subtitleTracks: [],
});
type Estimate = { durationSeconds: number; sizeBytes: number; videoSpeeds: number[]; audioSpeed: number | null };
/** 3000 s at twice the speed: 25 minutes. */
const estimate: Estimate = { durationSeconds: 3000, sizeBytes: 2 * GIB, videoSpeeds: [2], audioSpeed: null };

const estimate1080pVersion = vi.fn<(path: string, options: { version: string; laneCap: number }) => Promise<Estimate>>();
const submitSources = vi.fn();
let sizes: Record<string, number>;
let pictures: Record<string, [number, number]>;
let container: HTMLDivElement | null = null;
let root: Root | null = null;

const storageOf = (plan: string, limitGb: number | null, usedGb = 0) => ({
  plan,
  storageAddonCount: 0,
  limitBytes: limitGb === null ? null : limitGb * GIB,
  usedBytes: usedGb * GIB,
  reservedBytes: 0,
  usageRatio: 0,
  warningLevel: "ok",
  apps: [],
  lastReconciledAt: null,
});

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const make1080p = () => byTestId("import-quota-1080p");
const addButton = () =>
  Array.from(container?.querySelectorAll<HTMLButtonElement>("button") ?? []).find((button) =>
    (button.textContent ?? "").includes("ingestion.ui.addToLibrary"),
  ) ?? null;

const flush = async (rounds = 5) => {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 0);
      await promise;
    });
  }
};

const waitUntil = async (check: () => void, label: string) => {
  try {
    await vi.waitFor(
      async () => {
        await flush(1);
        check();
      },
      { timeout: 5_000 },
    );
  } catch (error) {
    console.error(`${P}:${label} submitted=${JSON.stringify(submitSources.mock.calls)} text:\n${document.body.textContent}`);
    throw error;
  }
};

const click = async (el: HTMLElement | null, label: string) => {
  if (!el) throw new Error(`${P}: nothing to click for ${label}: ${document.body.textContent}`);
  console.info(`${P}:click ${label}`);
  await act(async () => {
    el.click();
  });
  await flush();
};

const dropAndAdd = async (paths: string[]) => {
  await act(async () => {
    root?.render(<FileIngestionDialog open paths={paths} pathsNonce={1} onOpenChange={vi.fn()} />);
  });
  await waitUntil(() => expect(addButton()?.disabled).toBe(false), "add-enabled");
  await click(addButton(), "add");
};

const submitted = async () => {
  await waitUntil(() => expect(submitSources).toHaveBeenCalledTimes(1), "submitted");
  return submitSources.mock.calls[0][0].sources as Array<Record<string, unknown>>;
};

beforeEach(() => {
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  sizes = {};
  pictures = {};
  getAccountStorage.mockReset().mockResolvedValue(storageOf("tier1", 100));
  updateSubscription.mockReset();
  getMe.mockReset().mockResolvedValue({ user: { id: "user-1", access: null }, access: null });
  getBillingStatus
    .mockReset()
    .mockResolvedValue({ provider: "standin", checkoutAllowed: false, checkoutBlockedReason: "billing_provider_standin", subscription: null });
  setUser.mockReset();
  getTitleDetailsForLibrary
    .mockReset()
    .mockImplementation(async (_token: unknown, type: string, id: number) => ({ type, id, title: "Lantern Harbor", year: 2019, genres: [] }));
  estimate1080pVersion.mockReset().mockResolvedValue(estimate);
  submitSources.mockReset().mockResolvedValue({ submitted: [] });
  Object.assign(window, {
    sf: {
      scanFiles: vi.fn(async (paths: string[]) =>
        paths.map((path) => ({ path, name: path.split("/").pop() ?? path, size: sizes[path] ?? 20 * GIB, kind: "video" as const })),
      ),
      probeMedia: vi.fn(async (path: string) => probeOf(...(pictures[path] ?? [3840, 2160]))),
      checkVideoTimestamps: vi.fn(async () => ({ damaged: false, collapsedRatio: 0, durationSeconds: 3000, estimate: null })),
      estimate1080pVersion,
      runtimeJobs: { submitSources },
    },
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  window.localStorage.clear();
});

describe("FileIngestionDialog — a video above 1080p on Add", () => {
  it("@req INGS-QUAL-06[badger-desktop] is refused on Starter, and its 1080p version goes up instead when chosen", async () => {
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(make1080p()?.textContent).toContain("ingestion.brokenTimestamps.minutes:25"), "time");
    expect(byTestId("import-quota-offer")?.getAttribute("data-plan")).toBe("tier2");
    expect(submitSources).not.toHaveBeenCalled();
    await click(make1080p(), "1080p");
    const sources = await submitted();
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ filename: LANTERN, cap1080p: true });
    expect(JSON.stringify(sources[0])).toContain('"1080p"');
    expect(JSON.stringify(sources[0])).not.toContain("2160p");
  });

  it("@req INGS-QUAL-06[badger-desktop] shows that the time is being worked out, then the time", async () => {
    const { promise, resolve } = Promise.withResolvers<Estimate>();
    estimate1080pVersion.mockReturnValue(promise);
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(make1080p()).not.toBeNull(), "window");
    const before = make1080p()?.textContent;
    expect(before).not.toContain("brokenTimestamps");
    resolve(estimate);
    await waitUntil(() => expect(make1080p()?.textContent).toContain("ingestion.brokenTimestamps.minutes:25"), "time");
  });

  it("@req INGS-QUAL-06[badger-desktop] still offers the 1080p version when its time cannot be measured", async () => {
    estimate1080pVersion.mockRejectedValue(new Error("no sample"));
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(make1080p()).not.toBeNull(), "window");
    await click(make1080p(), "1080p");
    expect((await submitted())[0]).toMatchObject({ cap1080p: true });
  });

  it("@req INGS-QUAL-06[badger-desktop] judges the room on the 1080p version, not on the original", async () => {
    sizes[LANTERN] = 60 * GIB;
    getAccountStorage.mockResolvedValue(storageOf("tier1", 100, 50));
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(make1080p()?.textContent).toContain("minutes:25"), "time");
    await click(make1080p(), "1080p");
    expect(await submitted()).toHaveLength(1);
  });

  it("@req INGS-QUAL-06[badger-desktop] asks about the room next when even the 1080p version does not fit", async () => {
    getAccountStorage.mockResolvedValue(storageOf("tier1", 100, 99));
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(make1080p()?.textContent).toContain("minutes:25"), "time");
    await click(make1080p(), "1080p");
    await waitUntil(() => expect(byTestId("import-quota-summary")).not.toBeNull(), "room");
    expect(make1080p()).toBeNull();
    expect(submitSources).not.toHaveBeenCalled();
  });

  it("@req INGS-QUAL-06[badger-desktop] leaves the 4K file out when the same film comes in 1080p too", async () => {
    pictures[LANTERN_HD] = [1920, 1080];
    sizes[LANTERN_HD] = 5 * GIB;
    await dropAndAdd([LANTERN, LANTERN_HD]);
    await waitUntil(() => expect(make1080p()).not.toBeNull(), "window");
    await click(make1080p(), "1080p");
    const sources = await submitted();
    expect(sources.map((source) => source.filename)).toEqual([LANTERN_HD]);
    expect(sources[0].cap1080p).toBeUndefined();
  });

  it.each([
    ["Standard", storageOf("tier2", 400)],
    ["Scale", storageOf("tier3", 1000)],
    ["an unlimited account", storageOf("unlimited", null)],
  ])("@req INGS-QUAL-06[badger-desktop] sends the original on %s, without a question or a measure", async (_name, storage) => {
    getAccountStorage.mockResolvedValue(storage);
    await dropAndAdd([LANTERN]);
    const sources = await submitted();
    expect(sources[0]).toMatchObject({ filename: LANTERN });
    expect(sources[0].cap1080p).toBeUndefined();
    expect(estimate1080pVersion).not.toHaveBeenCalled();
  });

  it("@req INGS-QUAL-06[badger-desktop] asks nothing for a 1080p video on Starter", async () => {
    pictures[LANTERN] = [1920, 1080];
    await dropAndAdd([LANTERN]);
    expect((await submitted())[0].cap1080p).toBeUndefined();
    expect(make1080p()).toBeNull();
  });
});

describe("FileIngestionDialog — a video above 1080p on Standard, on a computer that makes the 360p copy", () => {
  const setAbove1080pChoice = vi.fn(async (value: string) => value);
  const window1080p = () => byTestId("import-above-1080p-dialog");
  const answer = (name: "add" | "without") => click(byTestId(`import-above-1080p-${name}`), name);

  const thisComputer = ({ choice = "ask", fallbackCopy = true } = {}) =>
    Object.assign(window.sf!, {
      deviceSettings: {
        getTranscode: async () => ({ fallbackCopy, answered: true, answer: "accepted" }),
        getAbove1080pChoice: async () => choice,
        setAbove1080pChoice,
      },
    });

  beforeEach(() => {
    setAbove1080pChoice.mockClear();
    getAccountStorage.mockResolvedValue(storageOf("tier2", 400));
    thisComputer();
  });

  it("@req INGS-QUAL-06[badger-desktop] shows what a 1080p version costs, and makes it beside the original when chosen", async () => {
    await dropAndAdd([LANTERN]);
    await waitUntil(
      () => expect(byTestId("import-above-1080p-cost")?.textContent).toBe("ingestion.above1080p.cost[ingestion.brokenTimestamps.about[ingestion.brokenTimestamps.minutes:25]]"),
      "cost",
    );
    expect(estimate1080pVersion).toHaveBeenCalledExactlyOnceWith(LANTERN, { version: "beside", laneCap: 3 });
    expect(submitSources).not.toHaveBeenCalled();
    await answer("add");
    const [source] = await submitted();
    expect(source).toMatchObject({ filename: LANTERN, desiredFormats: expect.arrayContaining(["1080p", "360p"]) });
    expect(source.cap1080p).toBeUndefined();
    expect(setAbove1080pChoice).not.toHaveBeenCalled();
  });

  it("@req INGS-QUAL-06[badger-desktop] imports the original alone when the version is declined", async () => {
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(window1080p()).not.toBeNull(), "window");
    await answer("without");
    expect((await submitted())[0]).toMatchObject({ filename: LANTERN, desiredFormats: ["360p"] });
  });

  it.each([
    ["add", "add"],
    ["without", "without"],
  ] as const)("@req INGS-QUAL-06[badger-desktop] keeps the answer %s when asked to remember it", async (button, stored) => {
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(window1080p()).not.toBeNull(), "window");
    await click(byTestId("import-above-1080p-remember"), "remember");
    await answer(button);
    await submitted();
    expect(setAbove1080pChoice).toHaveBeenCalledExactlyOnceWith(stored);
  });

  it.each([
    ["add", ["360p", "1080p"]],
    ["without", ["360p"]],
  ])("@req INGS-QUAL-06[badger-desktop] applies the remembered answer %s without a window or a measure", async (choice, formats) => {
    thisComputer({ choice });
    await dropAndAdd([LANTERN]);
    const [source] = await submitted();
    expect(new Set(source.desiredFormats as string[])).toEqual(new Set(formats));
    expect(window1080p()).toBeNull();
    expect(estimate1080pVersion).not.toHaveBeenCalled();
  });

  it("@req INGS-QUAL-06[badger-desktop] still offers the version when it cannot be measured", async () => {
    estimate1080pVersion.mockRejectedValue(new Error("no sample"));
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(byTestId("import-above-1080p-cost")?.textContent).toBe("ingestion.above1080p.costUnknown"), "cost");
    await answer("add");
    expect((await submitted())[0].desiredFormats).toContain("1080p");
  });

  it("@req INGS-QUAL-06[badger-desktop] counts the version when it judges the room", async () => {
    // 20 GB fits in the 20.5 GB left, the original with its 1080p version does not.
    getAccountStorage.mockResolvedValue(storageOf("tier2", 400, 379.5));
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(byTestId("import-above-1080p-cost")?.textContent).toContain("minutes:25"), "cost");
    await answer("add");
    await waitUntil(() => expect(byTestId("import-quota-summary")).not.toBeNull(), "room");
    expect(submitSources).not.toHaveBeenCalled();
  });

  it("@req INGS-QUAL-06[badger-desktop] shows the Scale plan, and comes back when it is closed", async () => {
    await dropAndAdd([LANTERN]);
    await waitUntil(() => expect(window1080p()).not.toBeNull(), "window");
    await click(byTestId("import-above-1080p-scale"), "scale");
    await waitUntil(() => expect(byTestId("import-quota-offer")?.getAttribute("data-plan")).toBe("tier3"), "scale");
    // The user asked for full quality, not for room.
    expect(byTestId("import-quota-dialog")?.textContent).toContain("Keeps playing when servers are busy");
    expect(byTestId("import-quota-dialog")?.textContent).not.toContain("More room for your library");
    expect(window1080p()).toBeNull();
    await click(byTestId("import-quota-cancel"), "cancel");
    await waitUntil(() => expect(window1080p()).not.toBeNull(), "back");
    expect(submitSources).not.toHaveBeenCalled();
  });

  it("@req INGS-QUAL-06[badger-desktop] asks nothing when the film also comes in 1080p", async () => {
    pictures[LANTERN_HD] = [1920, 1080];
    sizes[LANTERN_HD] = 5 * GIB;
    await dropAndAdd([LANTERN, LANTERN_HD]);
    expect((await submitted()).map((source) => source.filename).sort()).toEqual([LANTERN, LANTERN_HD].sort());
    expect(window1080p()).toBeNull();
  });

  it("@req INGS-QUAL-06[badger-desktop] asks nothing on Scale", async () => {
    getAccountStorage.mockResolvedValue(storageOf("tier3", 1000));
    await dropAndAdd([LANTERN]);
    expect((await submitted())[0].desiredFormats).toEqual(["360p"]);
    expect(estimate1080pVersion).not.toHaveBeenCalled();
  });

  it("asks nothing yet on a computer that makes no 360p copy, where no other version is stored", async () => {
    thisComputer({ fallbackCopy: false });
    await dropAndAdd([LANTERN]);
    await submitted();
    expect(window1080p()).toBeNull();
    expect(estimate1080pVersion).not.toHaveBeenCalled();
  });
});
