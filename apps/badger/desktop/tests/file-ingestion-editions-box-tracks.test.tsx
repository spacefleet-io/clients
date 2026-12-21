// @vitest-environment jsdom
/**
 * @req INGS-EDIT-09
 * @req INGS-DEDUP-01
 * @req INGS-DEDUP-02
 *
 * Each version row of the import's editions box carries its own folded track line: the counts, what the duplicate
 * check found, and, opened, every track with its tick. Found-again and shared tracks are unticked and cannot be ticked.
 */
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import FileIngestionEditionsBox, { type VersionTracks } from "@/components/FileIngestionEditionsBox";
import { planEditionSlot } from "@/components/fileIngestionEditionPlan";
import type { TrackCheckResult } from "@/components/fileIngestionTrackDedup";
import { initI18n } from "@/i18n";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UHD = "/drops/Lantern Harbor Extended 4K.mkv";
const HD = "/drops/Lantern Harbor Extended 1080p.mkv";

const plan = planEditionSlot({
  slotId: "slot",
  files: [
    { candidateId: "uhd", fileName: "Lantern Harbor Extended 4K.mkv", quality: "2160p", durationSeconds: 7_200 },
    { candidateId: "hd", fileName: "Lantern Harbor Extended 1080p.mkv", quality: "1080p", durationSeconds: 7_200 },
  ],
  storedEditions: [],
});

const storedTracks: TrackCheckResult["storedTracks"] = [
  { id: "stored-fr", kind: "audio", language: "fra", label: null, channels: 2 },
];

const versionTracks = new Map<string, VersionTracks>([
  [
    "uhd",
    {
      path: UHD,
      audio: [
        { index: 0, verdict: { kind: "shared", withFilename: HD, withIndex: 0 }, language: "eng", title: "English", channels: 6 },
        { index: 1, verdict: { kind: "found", storedTrackId: "stored-de" }, language: "deu", title: null, channels: 6 },
        { index: 2, verdict: { kind: "replaces", storedTrackId: "stored-fr" }, language: "fra", title: null, channels: 6 },
        { index: 3, verdict: { kind: "new" }, language: "eng", title: "Commentary", channels: 2 },
      ],
      subtitles: [{ index: 0, verdict: { kind: "shared", withFilename: HD, withIndex: 0 }, language: "eng", title: null, channels: null }],
    },
  ],
  [
    "hd",
    {
      path: HD,
      audio: [{ index: 0, verdict: { kind: "new" }, language: "eng", title: null, channels: 6 }],
      subtitles: [{ index: 0, verdict: { kind: "checking" }, language: "eng", title: null, channels: null }],
    },
  ],
]);

let container: HTMLDivElement;
let root: Root;
const onToggleTrack = vi.fn();

const render = (ticks: Record<string, boolean> = {}) =>
  act(() => {
    root.render(
      <FileIngestionEditionsBox
        plan={plan}
        storedEditions={[]}
        details={null}
        dropped={new Map()}
        answer={undefined}
        onAnswer={() => undefined}
        languageLabel={(code) => ({ eng: "English", fra: "French", deu: "German" })[code] ?? code}
        versionTracks={versionTracks}
        storedTracks={storedTracks}
        trackTicks={ticks}
        onToggleTrack={onToggleTrack}
        tracks={null}
      />
    );
  });

const rowOf = (candidateIndex: number) => container.querySelectorAll<HTMLElement>('[data-testid="edition-file"]')[candidateIndex]!;
const foldOf = (candidateIndex: number) => rowOf(candidateIndex).querySelector<HTMLButtonElement>('[data-testid="version-tracks-fold"]')!;

beforeAll(async () => {
  await initI18n("en");
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  onToggleTrack.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("version row track line (INGS-EDIT-09)", () => {
  it("folds each version's tracks into one line saying what the check found", () => {
    render();
    const quality = Array.from(container.querySelectorAll('[data-testid="edition-file"]')).map((row) => row.textContent ?? "");
    const uhdIndex = quality.findIndex((text) => text.includes("4K"));
    const hdIndex = 1 - uhdIndex;
    expect(foldOf(uhdIndex).textContent).toContain("4 audio · 1 subtitle");
    expect(foldOf(uhdIndex).textContent).toContain(", 1 already in this edition");
    expect(foldOf(uhdIndex).textContent).toContain(", 1 replaces a stored track");
    expect(foldOf(uhdIndex).textContent).toContain(", 2 shared with the 1080p");
    // Draft D: the version that keeps the shared tracks says nothing of them; its unfinished check shows.
    expect(foldOf(hdIndex).textContent).not.toContain("shared");
    expect(foldOf(hdIndex).textContent).toContain("listening for sound already stored…");
    expect(container.querySelector('[data-testid="version-track-row"]')).toBeNull();
    expect(container.querySelector('[data-testid="edition-tracks"]')).toBeNull();
  });

  it("opens on click: found and shared tracks unticked and locked, the others ticked with their note", () => {
    render();
    const uhdIndex = Array.from(container.querySelectorAll('[data-testid="edition-file"]')).findIndex((row) =>
      (row.textContent ?? "").includes("4K")
    );
    act(() => foldOf(uhdIndex).click());
    const rows = Array.from(rowOf(uhdIndex).querySelectorAll<HTMLElement>('[data-testid="version-track-row"]'));
    const view = rows.map((row) => {
      const tick = row.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
      return {
        verdict: row.dataset.verdict,
        ticked: tick.getAttribute("aria-checked"),
        locked: tick.disabled,
        label: tick.getAttribute("aria-label"),
        note: row.querySelector('[data-testid="version-track-note"]')?.textContent,
      };
    });
    expect(view).toEqual([
      { verdict: "shared", ticked: "false", locked: true, label: "English 5.1 surround", note: "Same sound as the 1080p's, stored once" },
      { verdict: "found", ticked: "false", locked: true, label: "German 5.1 surround", note: "Already in this edition, not stored again" },
      {
        verdict: "replaces",
        ticked: "true",
        locked: false,
        label: "French 5.1 surround",
        note: "Replaces French Stereo: same sound, more speakers",
      },
      { verdict: "new", ticked: "true", locked: false, label: "English Stereo · Commentary", note: "New" },
      { verdict: "shared", ticked: "false", locked: true, label: "English", note: "Same as the 1080p's, stored once" },
    ]);

    act(() => rows[3]!.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click());
    expect(onToggleTrack).toHaveBeenCalledWith("uhd:a:3", false);
  });

  it("shows a tick the user changed", () => {
    render({ "uhd:a:3": false });
    const uhdIndex = Array.from(container.querySelectorAll('[data-testid="edition-file"]')).findIndex((row) =>
      (row.textContent ?? "").includes("4K")
    );
    act(() => foldOf(uhdIndex).click());
    const commentary = rowOf(uhdIndex).querySelectorAll<HTMLElement>('[data-testid="version-track-row"]')[3]!;
    expect(commentary.querySelector('[role="checkbox"]')!.getAttribute("aria-checked")).toBe("false");
  });
});
