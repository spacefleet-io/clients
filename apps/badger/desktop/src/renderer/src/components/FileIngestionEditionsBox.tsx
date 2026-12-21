/**
 * "Editions and versions" in the import (INGS-EDIT-08, -09, INGS-EDIT-04): one box per edition a film's or episode's
 * dropped files make, each file as a version of it, and the questions still open on the row itself. Nothing is
 * preselected (Chris 2026-12-19): an open question keeps Add disabled until it is answered.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import type { TFunction } from "i18next";
import type { MediaDetails } from "@space/shared/libraryTypes";
import type { MediaEdition } from "@space/shared/mediaEditions";
import {
  NEW_EDITION_ANSWER,
  joinGroupAnswer,
  type EditionPlanAnswer,
  type EditionPlanFile,
  type EditionPlanGroup,
  type EditionPlanGroupAnswer,
  type EditionPlanQuestion,
  type EditionPlanSlot,
} from "@/components/fileIngestionEditionPlan";
import {
  compareVersions,
  formatImportLength,
  formatImportSize,
  type DroppedFileFacts,
  type Picture,
  type SourceKind,
  type StoredVersionFacts,
} from "@/components/fileIngestionVersionCompare";
import {
  trackFold,
  trackTick,
  trackTickKey,
  type TrackCheckResult,
  type TrackKind,
  type TrackRowVerdict,
} from "@/components/fileIngestionTrackDedup";

/** One track of a dropped video as its version row's track line lists it (INGS-EDIT-09). */
export type VersionTrackRow = { index: number; verdict: TrackRowVerdict; language: string; title: string | null; channels: number | null };
/** A dropped video's tracks; `path` is the file the duplicate check names it by. */
export type VersionTracks = { path: string; audio: VersionTrackRow[]; subtitles: VersionTrackRow[] };

type Props = {
  plan: EditionPlanSlot;
  /** The title's stored editions for this film or episode, versions and files included. */
  storedEditions: readonly MediaEdition[];
  details: Pick<MediaDetails, "audioTracks" | "subtitleTracks"> | null;
  /** What the probe read from each dropped file, by candidate id. */
  dropped: ReadonlyMap<string, DroppedFileFacts>;
  answer: EditionPlanAnswer | undefined;
  onAnswer: (answer: EditionPlanAnswer) => void;
  languageLabel: (code: string) => string;
  /** Each dropped video's tracks and what the duplicate check says of them (INGS-DEDUP-01/02), by candidate id. */
  versionTracks: ReadonlyMap<string, VersionTracks>;
  /** The stored tracks the check's verdicts point at. */
  storedTracks: TrackCheckResult["storedTracks"];
  /** Track ticks the user changed, by `trackTickKey`. */
  trackTicks: Readonly<Record<string, boolean>>;
  onToggleTrack: (key: string, ticked: boolean) => void;
  /** The toggles of tracks no version row lists (separate subtitle files), shown once under every edition. */
  tracks: ReactNode | null;
};

/** Several dropped files of one edition and one quality: the one kept, null while unanswered. */
type KeepChoice = { keepKey: string; quality: string; candidateIds: string[]; kept: string | null };

const pill = "rounded-full border px-2 py-0.5 text-[11px] font-medium";
const amberPill = `${pill} border-amber-400/50 bg-amber-400/10 text-amber-300`;
const plainPill = `${pill} border-border text-muted-foreground`;
const readyMark = "inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400";
const qualityChip = "rounded-full border border-border bg-background/60 px-2 py-0.5 text-xs font-semibold";
const card = (selected: boolean) =>
  `flex w-full cursor-pointer items-start gap-3 rounded-lg border p-3 text-left text-sm transition ${
    selected ? "border-primary/60 bg-primary/10" : "border-border hover:border-foreground/30"
  }`;
const radio = (selected: boolean) =>
  `mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${selected ? "border-primary bg-primary/40" : "border-muted-foreground"}`;

export default function FileIngestionEditionsBox({
  plan,
  storedEditions,
  details,
  dropped,
  answer,
  onAnswer,
  languageLabel,
  versionTracks,
  storedTracks,
  trackTicks,
  onToggleTrack,
  tracks,
}: Props) {
  const { t } = useTranslation();
  const firstQuestionRef = useRef<HTMLDivElement | null>(null);
  // Each version row's track line is folded until clicked (INGS-EDIT-09).
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());
  const firstQuestion = plan.questions[0] ?? null;
  const firstQuestionKey = firstQuestion ? `${plan.slotId}:${JSON.stringify(firstQuestion)}` : null;

  // The pane opens on the first open question (Chris 2026-12-19: "auto-scroll to the first question").
  useEffect(() => {
    if (firstQuestionKey) firstQuestionRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [firstQuestionKey]);
  const refFor = (question: EditionPlanQuestion) =>
    firstQuestion && JSON.stringify(question) === JSON.stringify(firstQuestion) ? firstQuestionRef : undefined;

  const editionName = (edition: Pick<MediaEdition, "name">) => edition.name || t("ingestion.editions.unnamedEdition");
  const lengthOf = (seconds: number | null | undefined) => (seconds ? formatImportLength(seconds) : t("ingestion.editions.unknown"));
  const unnamedName = (seconds: number | null) => t("ingestion.editions.unnamedName", { length: lengthOf(seconds) });

  const byKey = new Map(plan.groups.map((group) => [group.key, group]));
  /** The group whose edition this group's files land in: itself, or the group it joined. */
  const resolve = (group: EditionPlanGroup): EditionPlanGroup => {
    const joined = group.target.kind === "join" ? byKey.get(group.target.groupKey) : undefined;
    return joined ? resolve(joined) : group;
  };
  const storedOf = (group: EditionPlanGroup): MediaEdition | null => {
    const { target } = resolve(group);
    return target.kind === "existing" ? storedEditions.find((edition) => edition.id === target.editionId) ?? null : null;
  };
  const groupTitle = (group: EditionPlanGroup): string => {
    const { target } = resolve(group);
    if (target.kind === "existing") {
      const stored = storedOf(group);
      return stored ? editionName(stored) : t("ingestion.editions.unnamedEdition");
    }
    if (target.kind === "new") return target.name ?? unnamedName(target.durationSeconds);
    if (target.kind === "first") return t("ingestion.editions.firstEdition");
    return t("ingestion.editions.whichEdition");
  };

  const groupAnswerOf = (key: string): EditionPlanGroupAnswer | undefined => answer?.groups?.[key];
  const setGroup = (key: string, patch: EditionPlanGroupAnswer) =>
    onAnswer({ ...answer, groups: { ...answer?.groups, [key]: { ...groupAnswerOf(key), ...patch } } });
  const pickEdition = (key: string, edition: string) =>
    // Keep mine / Replace and which file to keep were asked about the edition picked before: they do not carry over.
    onAnswer({ ...answer, groups: { ...answer?.groups, [key]: { ...groupAnswerOf(key), edition, versions: {} } }, keep: {} });
  const pickKeep = (keepKey: string, candidateId: string) => onAnswer({ ...answer, keep: { ...answer?.keep, [keepKey]: candidateId } });

  const storedTrackSummary = (fileId: string): string => {
    if (!details) return "";
    const audio = [
      ...new Set(
        details.audioTracks
          .filter((track) => track.fileId === fileId)
          .map((track) => {
            const channels = storedTracks.find((stored) => stored.id === track.id)?.channels;
            return channels ? `${languageLabel(track.language)} ${channelName(t, channels)}` : languageLabel(track.language);
          })
      ),
    ];
    const subtitles = [
      ...new Set(details.subtitleTracks.filter((track) => track.fileId === fileId).map((track) => languageLabel(track.language))),
    ];
    return [
      audio.join(", "),
      subtitles.length > 0 ? t("ingestion.editions.subtitlesList", { list: subtitles.join(", ") }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const allFiles = plan.groups.flatMap((group) => group.files);
  /** The quality of the dropped version a track is shared with, by the path the check names it by. */
  const qualityOfPath = (path: string): string =>
    allFiles.find(({ file }) => versionTracks.get(file.candidateId)?.path === path)?.file.quality ?? path.split(/[\\/]/).pop() ?? path;
  const trackLabel = (kind: TrackKind, row: { language: string; title?: string | null; label?: string | null; channels: number | null }) => {
    const language = languageLabel(row.language);
    const base = kind === "audio" && row.channels ? `${language} ${channelName(t, row.channels)}` : language;
    const title = (row.title ?? row.label ?? "").trim();
    const meaningful =
      title !== "" &&
      !/^(und|undefined|unknown|none)$/i.test(title) &&
      title.toLowerCase() !== row.language.toLowerCase() &&
      title.toLowerCase() !== language.toLowerCase();
    return meaningful ? `${base} · ${title}` : base;
  };
  const spinner = <span className="inline-block h-[11px] w-[11px] animate-spin rounded-full border-2 border-[#555a70] border-t-[#f5a524]" />;
  const trackNote = (kind: TrackKind, verdict: TrackRowVerdict): ReactNode => {
    switch (verdict.kind) {
      case "new":
        return t("ingestion.editions.trackNoteNew");
      case "found":
        return t("ingestion.editions.trackNoteFound");
      case "replaces": {
        const stored = storedTracks.find((entry) => entry.id === verdict.storedTrackId);
        return t("ingestion.editions.trackNoteReplaces", { label: stored ? trackLabel(stored.kind, { ...stored, title: null }) : "" });
      }
      case "shared":
        return t(kind === "audio" ? "ingestion.editions.trackNoteSharedAudio" : "ingestion.editions.trackNoteSharedSubtitle", {
          quality: qualityOfPath(verdict.withFilename),
        });
      case "checking":
        return (
          <span className="inline-flex items-center gap-1.5">
            {spinner}
            {t("ingestion.editions.trackNoteChecking")}
          </span>
        );
      case "unchecked":
        return t("ingestion.editions.trackNoteUnchecked");
    }
  };
  /** The folded "N audio · N subtitles" line of a version row and, opened, its tracks with their ticks (INGS-EDIT-09). */
  const trackLine = (candidateId: string, rows: VersionTracks) => {
    const fold = trackFold({ audio: rows.audio.map((row) => row.verdict), subtitles: rows.subtitles.map((row) => row.verdict) });
    const open = openFolds.has(candidateId);
    const toggleFold = () =>
      setOpenFolds((previous) => {
        const next = new Set(previous);
        if (!next.delete(candidateId)) next.add(candidateId);
        return next;
      });
    const list = (kind: TrackKind, kindRows: VersionTrackRow[]) =>
      kindRows.length > 0 ? (
        <div>
          <div className="pb-0.5 pt-2 text-[11px] uppercase tracking-[0.12em] text-[#8a8da0]">
            {t(kind === "audio" ? "ingestion.editions.tracksAudio" : "ingestion.editions.tracksSubtitles")}
          </div>
          {kindRows.map((row) => {
            const key = trackTickKey(candidateId, kind, row.index);
            const { ticked, locked } = trackTick(row.verdict, trackTicks[key]);
            const greyed = row.verdict.kind === "found" || row.verdict.kind === "shared";
            return (
              <div
                key={key}
                className={`grid grid-cols-[18px_1fr_auto] items-center gap-2.5 border-t border-[rgba(51,55,74,0.6)] py-1.5 text-[13px] first-of-type:border-t-0 ${
                  greyed ? "text-[#8d90a3]" : ""
                }`}
                data-testid="version-track-row"
                data-verdict={row.verdict.kind}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={ticked}
                  aria-label={trackLabel(kind, row)}
                  disabled={locked}
                  onClick={() => onToggleTrack(key, !ticked)}
                  className={`flex h-[15px] w-[15px] items-center justify-center rounded-[4px] ${
                    ticked ? "bg-[#f5a524] text-[#1a1c28]" : "border-[1.5px] border-[#555a70]"
                  } ${locked ? "cursor-not-allowed opacity-40" : "cursor-pointer"}`}
                >
                  {ticked ? <Check className="h-[11px] w-[11px]" strokeWidth={3.5} /> : null}
                </button>
                <span className="min-w-0 truncate">{trackLabel(kind, row)}</span>
                <span
                  className={`text-right text-[11.5px] ${row.verdict.kind === "replaces" ? "text-[#fcd34d]" : "text-[#9a9db0]"}`}
                  data-testid="version-track-note"
                >
                  {trackNote(kind, row.verdict)}
                </span>
              </div>
            );
          })}
        </div>
      ) : null;
    return (
      <div>
        <button
          type="button"
          className="mt-1.5 flex cursor-pointer items-center gap-2 text-left text-[12.5px] text-[#b9bccb]"
          aria-expanded={open}
          onClick={toggleFold}
          data-testid="version-tracks-fold"
        >
          <span className="w-2.5 text-[11px] text-[#9a9db0]">{open ? "▾" : "▸"}</span>
          <span>
            {t("ingestion.editions.trackFoldAudio", { count: fold.audio })}
            {fold.subtitles > 0 ? ` · ${t("ingestion.editions.trackFoldSubtitles", { count: fold.subtitles })}` : ""}
            {fold.found > 0 ? <span className="text-[#9a9db0]">{t("ingestion.editions.trackFoldFound", { count: fold.found })}</span> : null}
            {fold.replaces > 0 ? (
              <span className="text-[#fcd34d]">{t("ingestion.editions.trackFoldReplaces", { count: fold.replaces })}</span>
            ) : null}
            {fold.shared > 0 && fold.sharedWith ? (
              <span className="text-[#9a9db0]">
                {t("ingestion.editions.trackFoldShared", { count: fold.shared, quality: qualityOfPath(fold.sharedWith) })}
              </span>
            ) : null}
          </span>
          {fold.checking ? (
            <span className="inline-flex items-center gap-1.5 text-[#9a9db0]">
              {"· "}
              {spinner}
              {t("ingestion.editions.trackFoldChecking")}
            </span>
          ) : null}
        </button>
        {open ? (
          <div className="mt-2 rounded-[10px] border border-[#33374a] bg-[#1a1c28] px-3 py-2" data-testid="version-tracks">
            {list("audio", rows.audio)}
            {list("subtitle", rows.subtitles)}
          </div>
        ) : null}
      </div>
    );
  };
  const fileLine = (file: EditionPlanFile) => {
    const facts = dropped.get(file.candidateId);
    return [
      file.fileName,
      facts?.sizeBytes ? formatImportSize(facts.sizeBytes) : null,
      file.durationSeconds ? formatImportLength(file.durationSeconds) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  // "Which one to keep?" sits under the first file it is about, open or answered, so the answer can still change.
  const keepChoices = new Map<string, KeepChoice>();
  for (const question of plan.questions) {
    if (question.kind === "keep" && question.candidateIds[0]) {
      keepChoices.set(question.candidateIds[0], { keepKey: question.keepKey, quality: question.quality, candidateIds: question.candidateIds, kept: null });
    }
  }
  for (const [keepKey, kept] of Object.entries(answer?.keep ?? {})) {
    const members = allFiles
      .filter(({ file, status }) => file.candidateId === kept || (status.kind === "notKept" && status.keptCandidateId === kept))
      .map(({ file }) => file);
    const first = members[0];
    if (first && members.length > 1) {
      keepChoices.set(first.candidateId, { keepKey, quality: first.quality, candidateIds: members.map((file) => file.candidateId), kept });
    }
  }

  // A stored edition two groups join lists its stored versions once.
  const listedStored = new Set<string>();

  const groupBox = (group: EditionPlanGroup, index: number) => {
    const { target } = group;
    const groupAnswer = groupAnswerOf(group.key);
    const editionOpen = target.kind === "ask";
    const asked = target.kind === "ask" || target.kind === "join" || ((target.kind === "existing" || target.kind === "new") && target.asked);
    const stored = storedOf(group);
    const leadLength = group.lead.durationSeconds;
    const closestId = target.kind === "ask" ? target.closestEditionId : group.guess.kind === "ask" ? group.guess.closestEditionId : null;
    const closest = closestId ? storedEditions.find((edition) => edition.id === closestId) ?? null : null;
    // Earlier groups this one may be the same edition as; one joined to another is offered through that other.
    const earlier = plan.groups.slice(0, index).filter((other) => other.target.kind !== "join");
    const questionsPill = group.questions.length > 0 ? <span className={amberPill}>{t("ingestion.editions.questions", { count: group.questions.length })}</span> : null;
    const namesLater = target.kind === "new" && !target.asked && (target.name === null || groupAnswer?.newEditionName !== undefined);

    const header = editionOpen ? (
      <>
        <span className="text-sm font-semibold">{t("ingestion.editions.whichEdition")}</span>
        {questionsPill}
        <span className="ml-auto text-xs text-muted-foreground">
          {closest
            ? t("ingestion.editions.fileVsEdition", { file: lengthOf(leadLength), edition: editionName(closest), length: lengthOf(closest.durationSeconds) })
            : t("ingestion.editions.fileLength", { length: lengthOf(leadLength) })}
        </span>
      </>
    ) : namesLater && target.kind === "new" ? (
      <>
        <input
          type="text"
          aria-label={t("ingestion.editions.nameLabel")}
          data-testid="edition-name"
          className="h-8 w-56 rounded-md border border-border bg-background px-2 text-sm font-semibold"
          value={groupAnswer?.newEditionName ?? unnamedName(target.durationSeconds)}
          onChange={(event) => setGroup(group.key, { newEditionName: event.target.value })}
        />
        {questionsPill ?? <span className={amberPill}>{t("ingestion.editions.newEdition")}</span>}
        <span className="ml-auto text-xs text-muted-foreground">{t("ingestion.editions.nameNowOrLater")}</span>
      </>
    ) : (
      <>
        <span className="text-sm font-semibold">
          {target.kind === "join" ? t("ingestion.editions.sameEditionAs", { name: groupTitle(resolve(group)) }) : groupTitle(group)}
        </span>
        {questionsPill ??
          (stored ? <span className={plainPill}>{t("ingestion.editions.inLibrary")}</span> : <span className={amberPill}>{t("ingestion.editions.newEdition")}</span>)}
        <span className="ml-auto text-xs text-muted-foreground">{lengthOf(stored ? stored.durationSeconds : leadLength)}</span>
      </>
    );

    const pickedEdition = groupAnswer?.edition;
    const editionQuestion = asked ? (
      <div ref={editionOpen ? refFor({ kind: "edition", groupKey: group.key }) : undefined} className="space-y-2" data-testid="edition-question">
        <label className={card(pickedEdition === NEW_EDITION_ANSWER)}>
          <input
            type="radio"
            className="sr-only"
            name={`edition-${plan.slotId}-${group.key}`}
            checked={pickedEdition === NEW_EDITION_ANSWER}
            onChange={() => pickEdition(group.key, NEW_EDITION_ANSWER)}
          />
          <span className={radio(pickedEdition === NEW_EDITION_ANSWER)} />
          <span className="flex-1 space-y-2">
            <span className="flex items-center justify-between gap-3">
              <span className="font-medium">{t("ingestion.editions.aNewEdition")}</span>
              {target.kind === "ask" && target.suggestion === "new" ? (
                <span className="text-xs text-muted-foreground">
                  {[t("ingestion.editions.suggested"), closest ? lengthDiff(t, leadLength, closest.durationSeconds, editionName(closest)) : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : null}
            </span>
            <span className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground">{t("ingestion.editions.nameLabel")}</span>
              <input
                type="text"
                aria-label={t("ingestion.editions.nameLabel")}
                className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-sm"
                value={groupAnswer?.newEditionName ?? unnamedName(leadLength)}
                onFocus={() => {
                  if (pickedEdition !== NEW_EDITION_ANSWER) pickEdition(group.key, NEW_EDITION_ANSWER);
                }}
                onChange={(event) => setGroup(group.key, { edition: NEW_EDITION_ANSWER, newEditionName: event.target.value })}
              />
              <span className="text-xs text-muted-foreground">{t("ingestion.editions.renameLater")}</span>
            </span>
          </span>
        </label>
        {earlier.map((other) => {
          const value = joinGroupAnswer(other.key);
          return (
            <label key={other.key} className={card(pickedEdition === value)}>
              <input
                type="radio"
                className="sr-only"
                name={`edition-${plan.slotId}-${group.key}`}
                checked={pickedEdition === value}
                onChange={() => pickEdition(group.key, value)}
              />
              <span className={radio(pickedEdition === value)} />
              <span className="flex flex-1 items-center justify-between gap-3">
                <span className="font-medium">{t("ingestion.editions.sameEditionAs", { name: groupTitle(other) })}</span>
                <span className="text-xs text-muted-foreground">{lengthOf(other.lead.durationSeconds)}</span>
              </span>
            </label>
          );
        })}
        {storedEditions.map((edition) => (
          <label key={edition.id} className={card(pickedEdition === edition.id)}>
            <input
              type="radio"
              className="sr-only"
              name={`edition-${plan.slotId}-${group.key}`}
              checked={pickedEdition === edition.id}
              onChange={() => pickEdition(group.key, edition.id)}
            />
            <span className={radio(pickedEdition === edition.id)} />
            <span className="flex flex-1 items-center justify-between gap-3">
              <span className="font-medium">{editionName(edition)}</span>
              <span className="text-xs text-muted-foreground">
                {t("ingestion.editions.addsAsVersion", { length: lengthOf(edition.durationSeconds), quality: group.lead.quality })}
              </span>
            </span>
          </label>
        ))}
      </div>
    ) : null;

    const replacedHere = new Set(group.files.flatMap(({ status }) => (status.kind === "sameQuality" ? [status.formatId] : [])));
    const storedListed = stored && !listedStored.has(stored.id) ? stored : null;
    if (stored) listedStored.add(stored.id);
    const otherStoredVersions = (storedListed?.versions ?? []).filter((version) => !replacedHere.has(version.id));

    return (
      <div key={group.key} className="rounded-xl border border-border bg-muted/20" data-testid="editions-box">
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">{header}</div>
        <div className="space-y-4 p-4">
          {otherStoredVersions.map((version) => {
            const file = storedListed?.files.find((entry) => entry.id === version.fileId);
            return (
              <div key={version.id} className="grid grid-cols-[4rem_1fr] items-start gap-3 opacity-60">
                <span className={qualityChip}>{version.quality}</span>
                <span className="text-sm text-muted-foreground">
                  {[t("ingestion.editions.alreadyStored"), file ? storedTrackSummary(file.id) : ""].filter(Boolean).join(" · ")}
                </span>
              </div>
            );
          })}
          {group.files.map(({ file, status }, fileIndex) => {
            const facts = dropped.get(file.candidateId);
            const storedVersion = status.kind === "sameQuality" ? stored?.versions.find((version) => version.id === status.formatId) ?? null : null;
            const storedFile = storedVersion ? stored?.files.find((entry) => entry.id === storedVersion.fileId) ?? null : null;
            const keep = keepChoices.get(file.candidateId);
            // A version not imported (not kept, or "Keep mine") lists no tracks.
            const imported = status.kind === "add" || (status.kind === "sameQuality" && status.answer !== "keep");
            const rowTracks = imported ? versionTracks.get(file.candidateId) : undefined;
            return (
              <div key={file.candidateId} className="grid grid-cols-[4rem_1fr] items-start gap-3" data-testid="edition-file">
                <span className={qualityChip}>{file.quality}</span>
                <div className="min-w-0 space-y-3">
                  <div className="flex items-center gap-3">
                    <span className={`min-w-0 flex-1 truncate text-sm ${status.kind === "notKept" ? "text-muted-foreground line-through" : ""}`}>
                      {fileLine(file)}
                    </span>
                    {status.kind === "add" && !editionOpen ? (
                      stored ? (
                        <span className={amberPill}>{t("ingestion.editions.newVersion")}</span>
                      ) : (
                        <span className={readyMark}>
                          <Check className="h-3 w-3" />
                          {t("ingestion.editions.ready")}
                        </span>
                      )
                    ) : null}
                    {status.kind === "notKept" ? <span className={plainPill}>{t("ingestion.editions.notKept")}</span> : null}
                  </div>
                  {rowTracks && rowTracks.audio.length + rowTracks.subtitles.length > 0 ? trackLine(file.candidateId, rowTracks) : null}
                  {fileIndex === 0 ? editionQuestion : null}
                  {keep ? (
                    <div
                      ref={keep.kept === null ? refFor({ kind: "keep", groupKey: group.key, keepKey: keep.keepKey, quality: keep.quality, candidateIds: keep.candidateIds }) : undefined}
                      className="space-y-2"
                      data-testid="keep-question"
                    >
                      <div className="text-sm">{t("ingestion.editions.keepWhich", { count: keep.candidateIds.length, quality: keep.quality })}</div>
                      {keep.candidateIds.map((candidateId) => {
                        const member = allFiles.find((entry) => entry.file.candidateId === candidateId)?.file;
                        if (!member) return null;
                        return (
                          <label key={candidateId} className={card(keep.kept === candidateId)}>
                            <input
                              type="radio"
                              className="sr-only"
                              name={`keep-${plan.slotId}-${keep.keepKey}`}
                              checked={keep.kept === candidateId}
                              onChange={() => pickKeep(keep.keepKey, candidateId)}
                            />
                            <span className={radio(keep.kept === candidateId)} />
                            <span className="min-w-0 flex-1 truncate">{fileLine(member)}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : null}
                  {status.kind === "sameQuality" && storedVersion && facts ? (
                    <div
                      ref={status.answer === null ? refFor({ kind: "version", groupKey: group.key, quality: file.quality, formatId: status.formatId }) : undefined}
                      className="space-y-3"
                      data-testid="version-question"
                    >
                      <div className="text-sm">{t("ingestion.editions.keepOrReplace", { quality: file.quality })}</div>
                      <div className="grid grid-cols-2 gap-2">
                        {(["keep", "replace"] as const).map((choice) => (
                          <label key={choice} className={card(status.answer === choice)}>
                            <input
                              type="radio"
                              className="sr-only"
                              name={`version-${plan.slotId}-${group.key}-${file.quality}`}
                              checked={status.answer === choice}
                              onChange={() => setGroup(group.key, { versions: { ...groupAnswer?.versions, [file.quality]: choice } })}
                            />
                            <span className={radio(status.answer === choice)} />
                            <span>
                              <span className="font-medium">
                                {t(choice === "keep" ? "ingestion.editions.keepMine" : "ingestion.editions.replace")}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {" · "}
                                {t(choice === "keep" ? "ingestion.editions.keepMineHint" : "ingestion.editions.replaceHint")}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                      <ComparisonTable
                        stored={{
                          codec: storedVersion.codec,
                          bitrateKbps: storedVersion.bitrateKbps,
                          sizeBytes: storedFile?.originalSizeBytes ?? (storedVersion.sizeMb ? storedVersion.sizeMb * 1024 * 1024 : null),
                          fileName: storedFile?.filename ?? "",
                        }}
                        dropped={facts}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2">
      <div className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">{t("ingestion.editions.sectionTitle")}</div>
      <div className="space-y-3">{plan.groups.map(groupBox)}</div>
      {tracks ? (
        <div className="rounded-xl border border-border bg-muted/20 p-4" data-testid="edition-tracks">
          {tracks}
        </div>
      ) : null}
    </div>
  );
}

const lengthDiff = (
  t: TFunction,
  fileSeconds: number | null,
  editionSeconds: number | null,
  edition: string
): string => {
  if (!fileSeconds || !editionSeconds) return "";
  const minutes = Math.round(Math.abs(fileSeconds - editionSeconds) / 60);
  if (minutes === 0) return t("ingestion.editions.sameLengthAs", { edition });
  return t(fileSeconds < editionSeconds ? "ingestion.editions.shorterThan" : "ingestion.editions.longerThan", { minutes, edition });
};

const channelName = (t: TFunction, channels: number): string => {
  if (channels === 1) return t("ingestion.editions.channelsMono");
  if (channels === 2) return t("ingestion.editions.channelsStereo");
  if (channels === 6) return t("ingestion.editions.channels51");
  if (channels === 8) return t("ingestion.editions.channels71");
  return t("ingestion.editions.channelsOther", { channels });
};

const SOURCE_KEYS: Record<SourceKind, string> = {
  remux: "ingestion.editions.source.remux",
  bluray: "ingestion.editions.source.bluray",
  "web-dl": "ingestion.editions.source.webDl",
  hdtv: "ingestion.editions.source.hdtv",
  dvd: "ingestion.editions.source.dvd",
};

function ComparisonTable({ stored, dropped }: { stored: StoredVersionFacts; dropped: DroppedFileFacts }) {
  const { t } = useTranslation();
  const rows = compareVersions(stored, dropped);
  const unknown = t("ingestion.editions.unknown");
  const picture = (value: Picture | null) =>
    value
      ? [
          t(value.codec === "sharper" ? "ingestion.editions.pictureSharper" : "ingestion.editions.pictureStandard"),
          value.mbps !== null ? `${value.mbps} Mb/s` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : unknown;
  const hdr = (value: "HDR10" | "HLG" | "none" | null) =>
    value === null ? unknown : value === "none" ? t("ingestion.editions.hdrNone") : value;
  const audio = (channels: number | null) => (channels === null ? unknown : channelName(t, channels));
  const size = (bytes: number | null) => (bytes ? formatImportSize(bytes) : unknown);
  const source = (kind: SourceKind | null) => (kind ? t(SOURCE_KEYS[kind]) : unknown);
  const table: Array<{ label: string; stored: string; dropped: string; better: boolean }> = [
    { label: t("ingestion.editions.rowPicture"), stored: picture(rows.picture.stored), dropped: picture(rows.picture.dropped), better: rows.picture.droppedBetter },
    { label: t("ingestion.editions.rowHdr"), stored: hdr(rows.hdr.stored), dropped: hdr(rows.hdr.dropped), better: rows.hdr.droppedBetter },
    { label: t("ingestion.editions.rowAudio"), stored: audio(rows.audio.stored), dropped: audio(rows.audio.dropped), better: rows.audio.droppedBetter },
    { label: t("ingestion.editions.rowSize"), stored: size(rows.size.stored), dropped: size(rows.size.dropped), better: false },
    { label: t("ingestion.editions.rowSource"), stored: source(rows.source.stored), dropped: source(rows.source.dropped), better: rows.source.droppedBetter },
  ];
  return (
    <div className="text-xs" data-testid="version-comparison">
      <table className="w-full">
        <thead>
          <tr className="text-muted-foreground">
            <th className="w-24 py-1 text-left font-normal" />
            <th className="py-1 text-left font-normal">{t("ingestion.editions.colStored")}</th>
            <th className="py-1 text-left font-normal">{t("ingestion.editions.colDropped")}</th>
          </tr>
        </thead>
        <tbody>
          {table.map((row) => (
            <tr key={row.label} className="border-t border-border/60">
              <td className="py-1.5 text-muted-foreground">{row.label}</td>
              <td className="py-1.5">{row.stored}</td>
              <td className={`py-1.5 ${row.better ? "text-amber-300" : ""}`}>{row.dropped}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 text-muted-foreground">
        {rows.betterCount > 0 ? t("ingestion.editions.betterOn", { count: rows.betterCount }) : t("ingestion.editions.betterOnNone")}
      </div>
    </div>
  );
}
