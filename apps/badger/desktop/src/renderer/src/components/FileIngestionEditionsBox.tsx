/**
 * "Editions and versions" in the import (INGS-EDIT-08, INGS-EDIT-04): the edition a film's or episode's dropped files
 * join, each file as a version of it, and the questions still open on the row itself. Nothing is preselected
 * (Chris 2026-12-19): an open question keeps Add disabled until it is answered.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { MediaDetails } from "@space/shared/libraryTypes";
import type { MediaEdition } from "@space/shared/mediaEditions";
import {
  NEW_EDITION_ANSWER,
  type EditionPlanAnswer,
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
  /** The track toggles, shown under the files. */
  tracks: ReactNode;
};

const pill = "rounded-full border px-2 py-0.5 text-[11px] font-medium";
const amberPill = `${pill} border-amber-400/50 bg-amber-400/10 text-amber-300`;
const plainPill = `${pill} border-border text-muted-foreground`;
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
  tracks,
}: Props) {
  const { t } = useTranslation();
  const firstQuestionRef = useRef<HTMLDivElement | null>(null);
  const firstQuestionKey = plan.questions[0] ? `${plan.slotId}:${JSON.stringify(plan.questions[0])}` : null;

  // The pane opens on the first open question (Chris 2026-12-19: "auto-scroll to the first question").
  useEffect(() => {
    if (firstQuestionKey) firstQuestionRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [firstQuestionKey]);

  const editionName = (edition: Pick<MediaEdition, "name">) => edition.name || t("ingestion.editions.unnamedEdition");
  const lengthOf = (seconds: number | null | undefined) => (seconds ? formatImportLength(seconds) : t("ingestion.editions.unknown"));
  const leadLength = plan.lead?.durationSeconds ?? null;
  const unnamedName = t("ingestion.editions.unnamedName", { length: lengthOf(leadLength) });

  const { target, guess } = plan;
  const asksEdition = guess?.kind === "ask";
  const editionQuestionOpen = plan.questions.some((question) => question.kind === "edition");
  const targetEdition = target.kind === "existing" ? storedEditions.find((edition) => edition.id === target.editionId) ?? null : null;
  const closest =
    target.kind === "ask" || asksEdition
      ? storedEditions.find((edition) => guess?.kind === "ask" && edition.id === guess.closestEditionId) ?? null
      : null;

  const header = (() => {
    if (editionQuestionOpen) {
      return {
        title: t("ingestion.editions.whichEdition"),
        right: closest
          ? t("ingestion.editions.fileVsEdition", {
              file: lengthOf(leadLength),
              edition: editionName(closest),
              length: lengthOf(closest.durationSeconds),
            })
          : t("ingestion.editions.fileLength", { length: lengthOf(leadLength) }),
      };
    }
    if (target.kind === "existing") {
      return { title: targetEdition ? editionName(targetEdition) : t("ingestion.editions.unnamedEdition"), right: lengthOf(targetEdition?.durationSeconds) };
    }
    if (target.kind === "new") return { title: target.name ?? unnamedName, right: lengthOf(target.durationSeconds) };
    return { title: t("ingestion.editions.firstEdition"), right: lengthOf(leadLength) };
  })();
  const headerPill =
    plan.questions.length > 0 ? (
      <span className={amberPill}>{t("ingestion.editions.questions", { count: plan.questions.length })}</span>
    ) : target.kind === "existing" ? (
      <span className={plainPill}>{t("ingestion.editions.inLibrary")}</span>
    ) : (
      <span className={amberPill}>{t("ingestion.editions.newEdition")}</span>
    );

  const setAnswer = (patch: EditionPlanAnswer) => onAnswer({ ...answer, ...patch });
  const pickEdition = (edition: string) => {
    // Keep mine / Replace was asked about the edition picked before: it does not carry over.
    onAnswer({ ...answer, edition, versions: {} });
  };

  const storedTrackSummary = (fileId: string): string => {
    if (!details) return "";
    const audio = [...new Set(details.audioTracks.filter((track) => track.fileId === fileId).map((track) => languageLabel(track.language)))];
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

  const answeredFiles = new Set(plan.files.filter(({ status }) => status.kind === "sameQuality").map(({ status }) => status.kind === "sameQuality" ? status.formatId : ""));
  const otherStoredVersions = (targetEdition?.versions ?? []).filter((version) => !answeredFiles.has(version.id));

  const firstQuestion = plan.questions[0] ?? null;

  const editionQuestion = asksEdition ? (
    <div ref={firstQuestion?.kind === "edition" ? firstQuestionRef : undefined} className="space-y-2" data-testid="edition-question">
      <label className={card(answer?.edition === NEW_EDITION_ANSWER)}>
        <input
          type="radio"
          className="sr-only"
          name={`edition-${plan.slotId}`}
          checked={answer?.edition === NEW_EDITION_ANSWER}
          onChange={() => pickEdition(NEW_EDITION_ANSWER)}
        />
        <span className={radio(answer?.edition === NEW_EDITION_ANSWER)} />
        <span className="flex-1 space-y-2">
          <span className="flex items-center justify-between gap-3">
            <span className="font-medium">{t("ingestion.editions.aNewEdition")}</span>
            {guess?.kind === "ask" && guess.suggestion === "new" ? (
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
              value={answer?.newEditionName ?? unnamedName}
              onFocus={() => {
                if (answer?.edition !== NEW_EDITION_ANSWER) pickEdition(NEW_EDITION_ANSWER);
              }}
              onChange={(event) => setAnswer({ edition: NEW_EDITION_ANSWER, newEditionName: event.target.value })}
            />
            <span className="text-xs text-muted-foreground">{t("ingestion.editions.renameLater")}</span>
          </span>
        </span>
      </label>
      {storedEditions.map((edition) => (
        <label key={edition.id} className={card(answer?.edition === edition.id)}>
          <input
            type="radio"
            className="sr-only"
            name={`edition-${plan.slotId}`}
            checked={answer?.edition === edition.id}
            onChange={() => pickEdition(edition.id)}
          />
          <span className={radio(answer?.edition === edition.id)} />
          <span className="flex flex-1 items-center justify-between gap-3">
            <span className="font-medium">{editionName(edition)}</span>
            <span className="text-xs text-muted-foreground">
              {t("ingestion.editions.addsAsVersion", {
                length: lengthOf(edition.durationSeconds),
                quality: plan.lead?.quality ?? "",
              })}
            </span>
          </span>
        </label>
      ))}
    </div>
  ) : null;

  return (
    <div className="space-y-2">
      <div className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">{t("ingestion.editions.sectionTitle")}</div>
      <div className="rounded-xl border border-border bg-muted/20" data-testid="editions-box">
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <span className="text-sm font-semibold">{header.title}</span>
          {headerPill}
          <span className="ml-auto text-xs text-muted-foreground">{header.right}</span>
        </div>
        <div className="space-y-4 p-4">
          {otherStoredVersions.map((version) => {
            const file = targetEdition?.files.find((entry) => entry.id === version.fileId);
            return (
              <div key={version.id} className="grid grid-cols-[4rem_1fr] items-start gap-3 opacity-60">
                <span className={qualityChip}>{version.quality}</span>
                <span className="text-sm text-muted-foreground">
                  {[t("ingestion.editions.alreadyStored"), file ? storedTrackSummary(file.id) : ""].filter(Boolean).join(" · ")}
                </span>
              </div>
            );
          })}
          {plan.files.map(({ file, status }, index) => {
            const facts = dropped.get(file.candidateId);
            const line = [
              file.fileName,
              facts?.sizeBytes ? formatImportSize(facts.sizeBytes) : null,
              file.durationSeconds ? formatImportLength(file.durationSeconds) : null,
            ]
              .filter(Boolean)
              .join(" · ");
            const storedVersion =
              status.kind === "sameQuality" ? targetEdition?.versions.find((version) => version.id === status.formatId) ?? null : null;
            const storedFile = storedVersion ? targetEdition?.files.find((entry) => entry.id === storedVersion.fileId) ?? null : null;
            return (
              <div key={file.candidateId} className="grid grid-cols-[4rem_1fr] items-start gap-3">
                <span className={qualityChip}>{file.quality}</span>
                <div className="min-w-0 space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 truncate text-sm">{line}</span>
                    {status.kind === "add" && !editionQuestionOpen ? (
                      <span className={amberPill}>{t("ingestion.editions.newVersion")}</span>
                    ) : null}
                  </div>
                  {index === 0 ? editionQuestion : null}
                  {status.kind === "sameQuality" && storedVersion && facts ? (
                    <div
                      ref={firstQuestion?.kind === "version" && firstQuestion.formatId === status.formatId ? firstQuestionRef : undefined}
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
                              name={`version-${plan.slotId}-${file.quality}`}
                              checked={status.answer === choice}
                              onChange={() => setAnswer({ versions: { ...answer?.versions, [file.quality]: choice } })}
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
          <div className="pl-[4.75rem]">{tracks}</div>
        </div>
      </div>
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
  const audio = (channels: number | null) => {
    if (channels === null) return unknown;
    if (channels === 1) return t("ingestion.editions.channelsMono");
    if (channels === 2) return t("ingestion.editions.channelsStereo");
    if (channels === 6) return t("ingestion.editions.channels51");
    if (channels === 8) return t("ingestion.editions.channels71");
    return t("ingestion.editions.channelsOther", { channels });
  };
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
