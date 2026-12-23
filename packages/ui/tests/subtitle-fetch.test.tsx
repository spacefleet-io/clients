// @vitest-environment jsdom
/**
 * @req PLAY-SUBGET-05[badger-desktop,badger-web-player]
 * @req PLAY-SUBGET-12[badger-desktop,badger-web-player]
 * @req PLAY-SUBGET-18[badger-desktop,badger-web-player]
 * @req PLAY-SUBGET-24[badger-desktop,badger-web-player]
 * @req PLAY-SUBGET-25[badger-desktop,badger-web-player]
 *
 * The shared "Get subtitles" flow: looks first, lists only the languages that exist (names only, nothing
 * preselected), says what is happening while storing, then says it was added; the unavailable, empty and offline
 * cases show a message with Back. A fetched subtitle's row replaces it with another version once confirmed.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SubtitleFetchCandidate } from "@space/shared/subtitleFetch";
import { SubtitleFetchFlow, type SubtitleFetchFlowProps } from "../src/badger/subtitle-fetch";

afterEach(cleanup);

let nextId = 1;
const candidate = (language: string, overrides: Partial<SubtitleFetchCandidate> = {}): SubtitleFetchCandidate => ({
  fileId: nextId++,
  language,
  hearingImpaired: false,
  foreignPartsOnly: false,
  release: "Sandglass (2021) 1080p WEB-DL",
  fileName: "sandglass.srt",
  downloadCount: 10,
  ready: true,
  ...overrides,
});

const renderFlow = (props: Partial<SubtitleFetchFlowProps>) =>
  render(
    <SubtitleFetchFlow
      uiLanguage="en"
      existingTracks={[]}
      search={async () => ({ reachable: true, subtitles: [] })}
      store={async () => {}}
      replace={async () => {}}
      onClose={() => {}}
      {...props}
    />
  );

describe("SubtitleFetchFlow", () => {
  it("looks first, then lists the languages that exist with nothing preselected (PLAY-SUBGET-05)", async () => {
    const { promise, resolve } = Promise.withResolvers<{ reachable: boolean; subtitles: SubtitleFetchCandidate[] }>();
    renderFlow({ search: () => promise });
    expect(screen.getByTestId("subtitle-fetch-looking").textContent).toContain("Looking for subtitles");
    await act(async () => resolve({ reachable: true, subtitles: [candidate("es"), candidate("es"), candidate("fr")] }));
    const entries = screen.getAllByTestId("subtitle-fetch-entry");
    expect(entries.map((entry) => entry.textContent)).toEqual(["French", "Spanish"]);
    expect(document.activeElement?.getAttribute("data-testid")).not.toBe("subtitle-fetch-entry");
  });

  it("says so straight away when no language has a subtitle", async () => {
    renderFlow({});
    await waitFor(() => expect(screen.getByTestId("subtitle-fetch-none")).toBeTruthy());
  });

  it("shows the credit the service sends under the pick list, its name linked, and none when it sends none (PLAY-SUBGET-25)", async () => {
    const credit = { text: "Subtitles provided by", name: "Example Subtitles", url: "https://subtitles.example" };
    renderFlow({ search: async () => ({ reachable: true, subtitles: [candidate("fr")], credit }) });
    const line = await screen.findByTestId("subtitle-fetch-credit");
    expect(line.textContent).toBe("Subtitles provided by Example Subtitles");
    const link = line.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://subtitles.example");
    expect(link?.textContent).toBe("Example Subtitles");
    cleanup();
    renderFlow({ search: async () => ({ reachable: true, subtitles: [candidate("fr")] }) });
    await screen.findAllByTestId("subtitle-fetch-entry");
    expect(screen.queryByTestId("subtitle-fetch-credit")).toBeNull();
  });

  it("reaches the added message under StrictMode's development remount", async () => {
    render(
      <React.StrictMode>
        <SubtitleFetchFlow
          uiLanguage="en"
          existingTracks={[]}
          search={async () => ({ reachable: true, subtitles: [candidate("fr")] })}
          store={async (_entry, report) => report("saving")}
          replace={async () => {}}
          onClose={() => {}}
        />
      </React.StrictMode>
    );
    fireEvent.click(await screen.findByTestId("subtitle-fetch-entry"));
    await waitFor(() => expect(screen.getByTestId("subtitle-fetch-added")).toBeTruthy());
  });

  it("shows the working-on-it message with Back when nothing can be offered (PLAY-SUBGET-12)", async () => {
    const onClose = vi.fn();
    renderFlow({ search: async () => ({ reachable: false, subtitles: [] }), onClose });
    await waitFor(() => expect(screen.getByTestId("subtitle-fetch-unavailable").textContent).toContain("working on it"));
    fireEvent.click(screen.getByTestId("subtitle-fetch-back"));
    expect(onClose).toHaveBeenCalled();
  });

  it("treats a failed search like an unavailable service", async () => {
    renderFlow({ search: async () => Promise.reject(new Error("503")) });
    await waitFor(() => expect(screen.getByTestId("subtitle-fetch-unavailable")).toBeTruthy());
  });

  it("does not search offline and says it needs a connection (PLAY-SUBGET-12)", () => {
    const search = vi.fn(async () => ({ reachable: true, subtitles: [] }));
    renderFlow({ offline: true, search });
    expect(screen.getByTestId("subtitle-fetch-offline").textContent).toBe("Needs an internet connection");
    expect(search).not.toHaveBeenCalled();
  });

  it("walks getting, downloading, saving, then added (PLAY-SUBGET-02)", async () => {
    let report!: (stage: "downloading" | "saving") => void;
    const stored = Promise.withResolvers<void>();
    const onAdded = vi.fn();
    const onClose = vi.fn();
    renderFlow({
      search: async () => ({ reachable: true, subtitles: [candidate("es")] }),
      store: (_entry, reportStage) => {
        report = reportStage;
        return stored.promise;
      },
      onAdded,
      onClose,
    });
    const [entry] = await screen.findAllByTestId("subtitle-fetch-entry");
    await act(async () => fireEvent.click(entry!));
    expect(screen.getByTestId("subtitle-fetch-progress").textContent).toBe("Getting Spanish subtitles");
    act(() => report("downloading"));
    expect(screen.getByTestId("subtitle-fetch-progress").textContent).toBe("Downloading");
    act(() => report("saving"));
    expect(screen.getByTestId("subtitle-fetch-progress").textContent).toBe("Saving to your media library");
    await act(async () => stored.resolve());
    expect(screen.getByTestId("subtitle-fetch-added").textContent).toBe("Spanish added");
    fireEvent.click(screen.getByTestId("subtitle-fetch-done"));
    expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ trackName: "Spanish" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("greys a subtitle the copy came with, offers another version of a fetched one, never downloads either again @req PLAY-SUBGET-18", async () => {
    const store = vi.fn(async () => {});
    const replace = vi.fn(async () => {});
    renderFlow({
      search: async () => ({ reachable: true, subtitles: [candidate("es"), candidate("fr"), candidate("it"), candidate("de")] }),
      existingTracks: [
        { language: "es", label: "Spanish", source: "upload" },
        // Fetched, but with no library id to replace it by: greyed like a file's.
        { language: "fr", label: "French", source: "fetched" },
        { id: "t-it", language: "it", label: "Italian", source: "fetched", objectKey: "k-it" },
      ],
      store,
      replace,
    });
    const entries = await screen.findAllByTestId("subtitle-fetch-entry");
    expect(screen.getAllByTestId("subtitle-fetch-already")).toHaveLength(2);
    const byLanguage = (tag: string) => entries.find((entry) => entry.dataset.language === tag) as HTMLButtonElement;
    expect(byLanguage("fr").disabled).toBe(true);
    expect(byLanguage("es").disabled).toBe(true);
    expect(byLanguage("es").dataset.action).toBe("none");
    expect(byLanguage("it").disabled).toBe(false);
    expect(byLanguage("it").dataset.action).toBe("replace");
    expect(byLanguage("it").textContent).toBe("♻ Italian · Try another version");
    expect(byLanguage("de").textContent).toBe("German");
    await act(async () => fireEvent.click(byLanguage("es")));
    expect(store).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(byLanguage("de")));
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ trackName: "German" }), expect.any(Function), expect.any(AbortSignal));
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the failure and the list again when storing fails", async () => {
    renderFlow({
      search: async () => ({ reachable: true, subtitles: [candidate("es")] }),
      store: async () => Promise.reject(new Error("upload")),
    });
    const [entry] = await screen.findAllByTestId("subtitle-fetch-entry");
    await act(async () => fireEvent.click(entry!));
    expect(screen.getByTestId("subtitle-fetch-failed").textContent).toContain("Couldn't add Spanish");
    expect(screen.getAllByTestId("subtitle-fetch-entry")).toHaveLength(1);
  });

  // @req PLAY-SUBGET-24[badger-desktop,badger-web-player]
  it("without a catalog id starts by naming the film: looks the title up, lists the matches, picking one searches it", async () => {
    const found = Promise.withResolvers<{ catalogId: number; title: string; year: string | null }[]>();
    const find = vi.fn((query: string) => (query === "Sandglass" ? found.promise : Promise.resolve([{ catalogId: 7, title: "Sandglass II", year: "2024" }])));
    const search = vi.fn(async (_match?: { catalogId: number; title: string; year: string | null }) => ({ reachable: true, subtitles: [candidate("es")] }));
    renderFlow({ findTitle: { query: "Sandglass", find }, search });
    expect(screen.getByTestId("subtitle-fetch-title-finding").textContent).toContain("Sandglass");
    expect((screen.getByTestId("subtitle-fetch-title-field") as HTMLInputElement).value).toBe("Sandglass");
    await act(async () => found.resolve([{ catalogId: 42, title: "Sandglass", year: "2021" }]));
    expect(screen.getAllByTestId("subtitle-fetch-title-match").map((row) => row.textContent)).toEqual(["Sandglass (2021)"]);
    expect(search).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("subtitle-fetch-title-field"), { target: { value: "Sandglass II" } });
    await act(async () => fireEvent.click(screen.getByTestId("subtitle-fetch-title-search")));
    expect(find).toHaveBeenLastCalledWith("Sandglass II");
    const [match] = await screen.findAllByTestId("subtitle-fetch-title-match");
    expect(match!.textContent).toBe("Sandglass II (2024)");

    await act(async () => fireEvent.click(match!));
    expect(search).toHaveBeenCalledWith({ catalogId: 7, title: "Sandglass II", year: "2024" });
    expect((await screen.findAllByTestId("subtitle-fetch-entry")).map((entry) => entry.textContent)).toEqual(["Spanish"]);
  });

  // @req PLAY-SUBGET-24[badger-desktop,badger-web-player]
  it("says nothing was found for the title and keeps the field to try another", async () => {
    renderFlow({ findTitle: { query: "Nowhere", find: async () => [] } });
    expect((await screen.findByTestId("subtitle-fetch-title-none")).textContent).toContain("Nowhere");
    expect(screen.getByTestId("subtitle-fetch-title-field")).toBeTruthy();
  });

  // @req PLAY-SUBGET-24[badger-desktop,badger-web-player]
  it("offers another title when the picked one has no subtitles", async () => {
    const find = vi.fn(async () => [{ catalogId: 42, title: "Sandglass", year: "2021" }]);
    renderFlow({ findTitle: { query: "Sandglass", find } });
    const match = await screen.findByTestId("subtitle-fetch-title-match");
    await act(async () => fireEvent.click(match));
    await screen.findByTestId("subtitle-fetch-none");
    await act(async () => fireEvent.click(screen.getByTestId("subtitle-fetch-other-title")));
    expect(find).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId("subtitle-fetch-title-match")).toBeTruthy();
  });
});

describe("SubtitleFetchFlow replacing a fetched subtitle from the list", () => {
  // Two French files: the fetched track holds the first (most downloaded), so the second is next.
  const held = () => candidate("fr", { downloadCount: 900 });
  const setup = (props: Partial<SubtitleFetchFlowProps> = {}) => {
    const current = held();
    const next = candidate("fr", { downloadCount: 5 });
    const track = { id: "t-fr", language: "fr", label: "French", source: `fetched:${current.fileId}`, objectKey: "k-fr" };
    renderFlow({
      search: async () => ({ reachable: true, subtitles: [current, next, candidate("de")] }),
      existingTracks: [track],
      ...props,
    });
    return { next, track };
  };
  const french = async () =>
    (await screen.findAllByTestId("subtitle-fetch-entry")).find((entry) => entry.dataset.language === "fr")!;

  it("asks to confirm before replacing, naming the subtitle @req PLAY-SUBGET-18", async () => {
    const replace = vi.fn(async () => {});
    setup({ replace });
    const row = await french();
    await act(async () => fireEvent.click(row));
    expect(screen.getByTestId("subtitle-fetch-confirm-title").textContent).toBe("Replace your French subtitle?");
    expect(screen.getByTestId("subtitle-fetch-confirm-body").textContent).toContain("doesn't match the video");
    expect(screen.getByTestId("subtitle-fetch-replace-keep").textContent).toBe("Keep the current one");
    expect(screen.getByTestId("subtitle-fetch-replace-confirm").textContent).toBe("Replace it");
    expect(screen.queryByTestId("subtitle-fetch-list")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("Replace it swaps in the next file under the old name and switches it on @req PLAY-SUBGET-18", async () => {
    const replaced = Promise.withResolvers<void>();
    const replace = vi.fn((_track: unknown, _file: unknown, _report: unknown, _signal: AbortSignal) => replaced.promise);
    const store = vi.fn(async () => {});
    const onAdded = vi.fn();
    const onClose = vi.fn();
    const { next, track } = setup({ replace, store, onAdded, onClose });
    const row = await french();
    await act(async () => fireEvent.click(row));
    await act(async () => fireEvent.click(screen.getByTestId("subtitle-fetch-replace-confirm")));
    // The replaced track carries its 5-minute pieces, deleted with it (PLAY-TRACK-10); this one has none.
    const replaces = { ...track, pieces: null };
    expect(replace).toHaveBeenCalledWith(replaces, next, expect.any(Function), expect.any(AbortSignal));
    expect(screen.getByTestId("subtitle-fetch-progress").textContent).toBe("Downloading");
    await act(async () => replaced.resolve());
    expect(screen.getByTestId("subtitle-fetch-replaced").textContent).toBe("French replaced with another version");
    fireEvent.click(screen.getByTestId("subtitle-fetch-done"));
    expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ trackName: "French", replaces, best: next }));
    expect(onClose).toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it("Keep the current one goes back to the list without replacing @req PLAY-SUBGET-18", async () => {
    const replace = vi.fn(async () => {});
    const onClose = vi.fn();
    setup({ replace, onClose });
    const row = await french();
    await act(async () => fireEvent.click(row));
    fireEvent.click(screen.getByTestId("subtitle-fetch-replace-keep"));
    expect(screen.queryByTestId("subtitle-fetch-confirm-replace")).toBeNull();
    expect(screen.getAllByTestId("subtitle-fetch-entry")).toHaveLength(2);
    expect(replace).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Escape on the confirmation goes back to the list, and nothing behind it sees the key @req PLAY-SUBGET-18", async () => {
    const replace = vi.fn(async () => {});
    const onClose = vi.fn();
    const behind = vi.fn();
    document.addEventListener("keydown", behind);
    try {
      setup({ replace, onClose });
      const row = await french();
    await act(async () => fireEvent.click(row));
      fireEvent.keyDown(screen.getByTestId("subtitle-fetch-replace-confirm"), { key: "Escape" });
      expect(screen.queryByTestId("subtitle-fetch-confirm-replace")).toBeNull();
      expect(screen.getByTestId("subtitle-fetch-list")).toBeTruthy();
      expect(behind).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      // Back on the list still leaves.
      fireEvent.click(screen.getByTestId("subtitle-fetch-back"));
      expect(onClose).toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", behind);
    }
  });

  it("says no other version is left, without asking, when the subtitle holds the last file @req PLAY-SUBGET-18", async () => {
    const replace = vi.fn(async () => {});
    const only = held();
    renderFlow({
      search: async () => ({ reachable: true, subtitles: [only] }),
      existingTracks: [{ id: "t-fr", language: "fr", label: "French", source: `fetched:${only.fileId}`, objectKey: "k-fr" }],
      replace,
    });
    const row = await french();
    await act(async () => fireEvent.click(row));
    expect(screen.queryByTestId("subtitle-fetch-confirm-replace")).toBeNull();
    expect(screen.getByTestId("subtitle-fetch-none-left").textContent).toBe("No other version of French left");
    expect(screen.getAllByTestId("subtitle-fetch-entry")).toHaveLength(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the failure over the list when replacing fails @req PLAY-SUBGET-18", async () => {
    const onAdded = vi.fn();
    setup({ replace: async () => Promise.reject(new Error("upload")), onAdded });
    const row = await french();
    await act(async () => fireEvent.click(row));
    await act(async () => fireEvent.click(screen.getByTestId("subtitle-fetch-replace-confirm")));
    expect(screen.getByTestId("subtitle-fetch-replace-failed").textContent).toBe("Couldn't replace French. Try again.");
    expect(screen.getAllByTestId("subtitle-fetch-entry")).toHaveLength(2);
    expect(onAdded).not.toHaveBeenCalled();
  });
});
