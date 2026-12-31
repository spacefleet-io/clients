/**
 * The import cards of the top bar's Jobs panel (UX-JOBS-01, UX-JOBS-02, UX-JOBS-03), the same in every desktop app that
 * lists its imports from main (`./main`). The app gives its words (`./strings`), its calls to main, how it counts what
 * it imports, and what one card shows of its own.
 */
import { useEffect, useState, type ReactNode } from "react";
import { formatCount, formatLocalizedStorage } from "@space/shared/format";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { IMPORT_FAILURE_REASONS, importFailureReason, type ImportFailureReason } from "@space/shared/importFailure";
import { useAppBusyMark } from "@space/ui/app-busy-mark";
import {
  DesktopCompletedJobRow,
  DesktopFailedJobDetail,
  DesktopJobActionButton,
  DesktopJobFailureGroups,
  DesktopJobGroupCard,
  DesktopJobProgress,
  DesktopJobRow,
  DesktopJobStatusPill,
  DesktopJobsEmpty,
  DesktopJobsFilterBar,
  DesktopJobsLoadingSkeleton,
  DesktopJobsSheet,
  desktopTopNavIconActionClassName,
  useStaggeredDismiss,
  type DesktopJobFailureGroup,
  type DesktopJobFilter,
  type DesktopJobTone,
} from "../components";
import type { ImportJobTextKey, ImportJobTranslate } from "./strings";
import { IMPORT_INTERRUPTED, importEnded, importJobRetryable, type ImportJob, type ImportRetry, type ImportStatus } from "./types";

/** What the cards ask main to do. */
export type ImportJobActions = {
  dismiss: (id: string) => unknown;
  cancel: () => unknown;
  retry: (id: string) => Promise<ImportRetry>;
  findFolder: (id: string) => Promise<ImportRetry | { cancelled: true }>;
};

const pluralForm = (language: ClientUiLanguage, n: number): "one" | "other" => (new Intl.PluralRules(language).select(n) === "one" ? "one" : "other");

/**
 * Why a whole import stopped, as the user reads it, in the Jobs panel and the bell: the app closing, a publish other
 * saves kept beating (the server's 409 `version_conflict`, PAR-UP-03), or the sentence of the error's class.
 */
export const importErrorPart = (error: string): { key: ImportJobTextKey } => {
  if (error === IMPORT_INTERRUPTED) return { key: "jobs.interrupted" };
  const reason = importFailureReason(error);
  return { key: reason === "conflict" ? "import.conflict" : `jobs.failed.what.${reason}` };
};

/** UX-JOBS-03: the first line of a card that stopped or left files out: what happened, in plain words. */
const failedWhat = (t: ImportJobTranslate, job: ImportJob): string => {
  if (job.status.phase !== "failed") return t("jobs.failed.whatSomeFiles");
  const error = job.status.error ?? "";
  if (error === IMPORT_INTERRUPTED) return t("jobs.failed.whatInterrupted");
  const reason = importFailureReason(error);
  return t(reason === "conflict" ? "jobs.failed.whatConflict" : `jobs.failed.what.${reason}`);
};

/** Whether the import, or a file of it, was refused because a request to go back to the free plan is open (ACCT-PLAN-13). */
const uploadsPaused = (job: ImportJob): boolean =>
  importFailureReason(job.status.error ?? "") === "paused" || job.failures.some((failure) => importFailureReason(failure.error) === "paused");

/** A reason only one app's files can fail for (a locked book): its group's key and its sentence, or null for any other error. */
export type OwnImportFailure = (error: string) => { key: string; label: (n: number) => string } | null;

/** The files an import left out, one group per reason ("13 files not found: …"), each with its files' names only; the app's own reasons come first. */
export function importFailureGroups(
  t: ImportJobTranslate,
  language: ClientUiLanguage,
  failures: ImportJob["failures"],
  ownFailure?: OwnImportFailure
): DesktopJobFailureGroup[] {
  const own = new Map<string, { label: (n: number) => string; files: string[] }>();
  const byReason = new Map<ImportFailureReason, string[]>();
  for (const failure of failures) {
    const found = ownFailure?.(failure.error);
    if (found) {
      const group = own.get(found.key);
      if (group) group.files.push(fileName(failure.file));
      else own.set(found.key, { label: found.label, files: [fileName(failure.file)] });
      continue;
    }
    const reason = importFailureReason(failure.error);
    const files = byReason.get(reason);
    if (files) files.push(fileName(failure.file));
    else byReason.set(reason, [fileName(failure.file)]);
  }
  return [
    ...[...own].map(([key, { label, files }]) => ({ key, label: label(files.length), files })),
    ...IMPORT_FAILURE_REASONS.filter((reason) => byReason.has(reason)).map((reason) => {
      const files = byReason.get(reason)!;
      return { key: reason, label: t(`jobs.reason.${reason}.${pluralForm(language, files.length)}`, { n: files.length }), files };
    }),
  ];
}

/**
 * UX-JOBS-03: what a stopped card offers and why it was last refused. `refused` is the answer of the last try
 * ("missing" until main's next list says so too), cleared when the job comes back from main changed.
 */
function useImportRetry(job: ImportJob, actions: ImportJobActions) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<"busy" | "missing" | null>(null);
  useEffect(() => setRefused(null), [job]);
  const missing = refused === "missing" || job.sourcesMissing === true;
  const run = async () => {
    setBusy(true);
    try {
      const answer: ImportRetry | { cancelled: true } = missing
        ? await actions.findFolder(job.id)
        : await actions.retry(job.id);
      console.info(`[import-jobs] ${missing ? "find folder" : "import again"} for ${job.id}: ${JSON.stringify(answer)}`);
      if ("started" in answer && !answer.started && answer.reason !== "gone") setRefused(answer.reason);
    } catch (error) {
      console.warn(`[import-jobs] trying ${job.id} again failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };
  return { busy, missing, refused, run };
}

/** What an ended import added, found already there and could not import, each count in its own plural form. */
export const importCountsText = (t: ImportJobTranslate, language: ClientUiLanguage, status: ImportStatus): string =>
  [
    t(`jobs.counts.added.${pluralForm(language, status.imported)}`, { n: formatCount(status.imported, language) }),
    t(`jobs.counts.skipped.${pluralForm(language, status.skipped)}`, { n: formatCount(status.skipped, language) }),
    t(`jobs.counts.failed.${pluralForm(language, status.failed)}`, { n: formatCount(status.failed, language) }),
  ].join(" · ");

/** The import's first source, then "and 2 more" for the others. */
export const importNameText = (t: ImportJobTranslate, language: ClientUiLanguage, first: string, others: number): string =>
  others > 0 ? t(`jobs.more.${pluralForm(language, others)}`, { name: first, n: others }) : first;

/** One line for where an import stands (PAR-UP-04): reading, waiting for the review, uploading, adding, done, failed or stopped. */
export function importLine(t: ImportJobTranslate, language: ClientUiLanguage, status: ImportStatus): string | null {
  if (status.running && status.waiting) return t("import.waitingConnection");
  switch (status.phase) {
    case "idle":
      return null;
    case "scanning":
      return status.total > 0
        ? t(`import.scanningCount.${pluralForm(language, status.total)}`, {
            done: formatCount(status.done, language),
            total: formatCount(status.total, language),
          })
        : t("import.scanning");
    case "review":
      return t("import.review.ready");
    case "uploading":
      return t("import.uploading", {
        done: formatCount(status.done, language),
        total: formatCount(status.total, language),
        doneSize: formatLocalizedStorage(status.bytesDone, language),
        totalSize: formatLocalizedStorage(status.bytesTotal, language),
      });
    case "publishing":
      return t("import.publishing");
    case "done":
      return t("import.done", {
        imported: formatCount(status.imported, language),
        skipped: formatCount(status.skipped, language),
        failed: formatCount(status.failed, language),
      });
    case "failed":
      return t(importErrorPart(status.error ?? "").key);
    case "cancelled":
      return t("jobs.status.cancelled");
  }
}

export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Which filter chips list a job: a running import is active, one ready to review is queued (UX-JOBS-01). */
export function importJobMatches(job: ImportJob, filter: DesktopJobFilter): boolean {
  const { phase, running, failed } = job.status;
  switch (filter) {
    case "all":
      return true;
    case "active":
      return running;
    case "queued":
      return phase === "review";
    case "completed":
      return phase === "done" || phase === "cancelled";
    case "failed":
      return phase === "failed" || failed > 0;
  }
}

/** The ended phases: the row gets the bin instead of the X. */
const importJobEnded = (status: ImportStatus) => !status.running && importEnded(status.phase);

/** UX-JOBS-02: an import's pill, in the same words and colours as Badger's job pills. Still running (the library
 * reloads after the last song), it reads Uploading, never Done. */
const importPill = (status: ImportStatus): { key: ImportJobTextKey; tone: DesktopJobTone } => {
  if (status.running && status.waiting) return { key: "jobs.status.paused", tone: "amber" };
  if (status.running && status.phase !== "scanning") return { key: "jobs.status.uploading", tone: "cyan" };
  switch (status.phase) {
    case "scanning":
      return { key: "jobs.status.scanning", tone: "blue" };
    case "review":
      return { key: "jobs.status.review", tone: "amber" };
    case "done":
      return { key: "jobs.status.done", tone: "emerald" };
    case "failed":
      return { key: "jobs.status.failed", tone: "destructive" };
    case "cancelled":
      return { key: "jobs.status.cancelled", tone: "neutral" };
    default:
      return { key: "jobs.status.uploading", tone: "cyan" };
  }
};

/** This account's imports, live: null until the first answer (the panel shows the loading cards meanwhile). */
export function useImportJobs<Job extends ImportJob>(source: {
  getImportJobs: () => Promise<Job[]>;
  onImportJobs: (listener: (jobs: Job[]) => void) => () => void;
}): Job[] | null {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  useEffect(() => {
    let live = true;
    void source.getImportJobs().then((list) => {
      if (live) setJobs(list);
    });
    const off = source.onImportJobs(setJobs);
    return () => {
      live = false;
      off();
    };
  }, [source]);
  return jobs;
}

/** Other work an app lists above its imports, in the same panel and under the same filter (Parrot's exports). */
export type OtherJobs = { count: number; activeCount: number; shown: (filter: DesktopJobFilter) => ReactNode | null };

/**
 * UX-JOBS-01: the top bar's Jobs item: the flask, the side panel, the filter, and this account's imports (running,
 * ready to review, finished, stopped, failed), drawn by `children` from the ones the filter shows. `open` lets a
 * failed job's notice lead here (UX-NOTICE-10).
 */
export function ImportJobsPanel<Job extends ImportJob>({
  t,
  jobs,
  background,
  others,
  open,
  onOpenChange,
  children,
}: {
  t: ImportJobTranslate;
  /** Null while main has not answered yet. */
  jobs: Job[] | null;
  /** The quiet lines of the work that runs on its own (UX-JOBS-02). */
  background?: ReactNode;
  others?: OtherJobs;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: (shown: Job[]) => ReactNode;
}) {
  const [filter, setFilter] = useState<DesktopJobFilter>("all");
  const list = jobs ?? [];
  const shown = list.filter((job) => importJobMatches(job, filter));
  const shownOthers = others?.shown(filter) ?? null;
  const activeCount = list.filter((job) => job.status.running).length + (others?.activeCount ?? 0);
  // REL-UPD-08: the update modal waits while a job runs (a restart would cut it).
  useAppBusyMark(activeCount > 0);

  return (
    <DesktopJobsSheet
      title={t("jobs.title")}
      subtitle={t("jobs.subtitle")}
      activeCount={activeCount}
      jobCount={list.length + (others?.count ?? 0)}
      triggerClassName={desktopTopNavIconActionClassName}
      testId="nav-jobs"
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="flex flex-col gap-4 p-4" data-testid="import-jobs">
        {background}
        <DesktopJobsFilterBar
          value={filter}
          onChange={setFilter}
          labels={{
            all: t("jobs.filterAll"),
            active: t("jobs.filterActive"),
            queued: t("jobs.filterQueued"),
            completed: t("jobs.filterCompleted"),
            failed: t("jobs.filterFailed"),
          }}
        />
        {jobs === null ? (
          <DesktopJobsLoadingSkeleton testId="import-jobs-loading" />
        ) : shown.length === 0 && !shownOthers ? (
          <DesktopJobsEmpty title={t("jobs.emptyTitle")} subtitle={t("jobs.emptySubtitle")} />
        ) : (
          <>
            {shownOthers}
            {shown.length > 0 && children(shown)}
          </>
        )}
      </div>
    </DesktopJobsSheet>
  );
}

/** What an app puts on one import's card: its title and small cover instead of the source's name, and rows under its own. */
export type ImportJobCard = { title?: string; cover?: string | null; children?: ReactNode };

type ImportJobListProps<Job extends ImportJob> = {
  t: ImportJobTranslate;
  language: ClientUiLanguage;
  jobs: Job[];
  /** `card`: a group card like a Badger title, in the panel. `row`: the rows alone, in a title's own Jobs tab. */
  variant: "card" | "row";
  actions: ImportJobActions;
  /** "12 songs": how many the import found. */
  unitCount: (n: number) => string;
  /** Opens the review of an import that waits for it; an app without a review leaves it out. */
  onReview?: () => void;
  /** The app's own reasons a file was left out. */
  ownFailure?: OwnImportFailure;
  cardOf?: (job: Job) => ImportJobCard;
};

/**
 * The imports, with the shared removal animation. A running import has the X (it stops what is left; what is already
 * in stays), an ended one the bin; one ready to review opens the review on a click.
 */
export function ImportJobList<Job extends ImportJob>({ jobs, cardOf, ...shared }: ImportJobListProps<Job>) {
  const { dismissing, scheduleDismiss } = useStaggeredDismiss();
  return (
    <ul className={shared.variant === "card" ? "flex flex-col gap-3" : "flex flex-col gap-2"}>
      {jobs.map((job) => (
        <ImportJobItem
          key={job.id}
          {...shared}
          job={job}
          removing={dismissing.has(job.id)}
          onDismiss={() => scheduleDismiss(job.id, () => void shared.actions.dismiss(job.id))}
          card={shared.variant === "card" ? cardOf?.(job) : undefined}
        />
      ))}
    </ul>
  );
}

function ImportJobItem({
  t,
  language,
  job,
  removing,
  onReview,
  onDismiss,
  variant,
  actions,
  unitCount,
  ownFailure,
  card,
}: Omit<ImportJobListProps<ImportJob>, "jobs" | "cardOf"> & { job: ImportJob; removing: boolean; onDismiss: () => void; card: ImportJobCard | undefined }) {
  const { status } = job;
  const ended = importJobEnded(status);
  const first = job.sources[0] ? fileName(job.sources[0]) : "";
  const name = importNameText(t, language, first, Math.max(0, job.sources.length - 1));
  const started = new Date(job.startedAt).toLocaleString(language);
  const pill = importPill(status);
  const pillNode = (
    <DesktopJobStatusPill tone={pill.tone} testId="import-job-status">
      {t(pill.key)}
    </DesktopJobStatusPill>
  );
  const badge =
    onReview && status.phase === "review" && !status.running ? (
      <button
        type="button"
        className="rounded-full"
        onClick={(event) => {
          // The card's header opens and closes on a click; the pill opens the review instead.
          event.stopPropagation();
          onReview();
        }}
        data-testid="import-job-review"
      >
        {pillNode}
      </button>
    ) : (
      pillNode
    );
  // Uploading, the counts are the file's; once it ended, what it added, found already there and could not import.
  const counted = ended && (status.imported > 0 || status.skipped > 0 || status.failed > 0);
  const counts = counted ? importCountsText(t, language, status) : null;
  const line = ended ? null : importLine(t, language, status);
  const retryable = importJobRetryable(job);
  const retry = useImportRetry(job, actions);
  // UX-JOBS-02 (Chris 2026-12-12): every card starts closed, running or stopped alike, as Badger's do; its pill and its
  // "Try again" stay on the closed header. Only the chevron opens it.
  const [expanded, setExpanded] = useState(false);
  const action = ended ? (
    <DesktopJobActionButton kind="remove" label={t("jobs.remove")} onClick={onDismiss} disabled={removing} testId="import-job-remove" />
  ) : (
    <DesktopJobActionButton kind="cancel" label={t("jobs.cancel")} onClick={() => void actions.cancel()} testId="import-job-cancel" />
  );
  const progress =
    status.phase === "uploading" && status.bytesTotal > 0 ? (
      <DesktopJobProgress percent={Math.min(100, (status.bytesDone / status.bytesTotal) * 100)} testId="import-job-bar" />
    ) : null;
  const extra = (
    <>
      {line ? (
        <p className="mt-2 truncate text-xs text-muted-foreground" data-testid="import-job-progress">
          {line}
        </p>
      ) : null}
      {counts && variant === "row" ? (
        <p className="mt-2 text-xs" data-testid="import-job-counts">
          {counts}
        </p>
      ) : null}
      {retryable ? (
        <DesktopFailedJobDetail
          testId="import-job-failed"
          what={status.phase === "failed" ? <span data-testid="import-job-error">{failedWhat(t, job)}</span> : failedWhat(t, job)}
          meaning={t(
            retry.refused === "busy"
              ? "jobs.failed.meaningBusy"
              : retry.missing
                ? "jobs.failed.meaningMissing"
                : uploadsPaused(job)
                  ? "jobs.failed.meaningPaused"
                  : "jobs.failed.meaningRetry"
          )}
          action={{
            label: t(retry.missing ? "jobs.failed.actionFindFolder" : "jobs.failed.actionImportAgain"),
            onClick: () => void retry.run(),
            busy: retry.busy,
            testId: "import-job-retry",
          }}
        />
      ) : null}
      <DesktopJobFailureGroups groups={importFailureGroups(t, language, job.failures, ownFailure)} filesLabel={t("jobs.reason.files")} testId="import-job-failures" />
    </>
  );

  if (variant === "row") {
    return (
      <li data-testid="import-job" data-phase={status.phase}>
        {ended ? (
          <DesktopCompletedJobRow removing={removing} title={name} meta={started} badge={badge} extra={extra} action={action} />
        ) : (
          <DesktopJobRow title={name} filename={started} badge={badge} progress={progress} extra={extra} action={action} />
        )}
      </li>
    );
  }
  return (
    <li data-testid="import-job" data-phase={status.phase}>
      <DesktopJobGroupCard
        removing={removing}
        expanded={expanded}
        onToggle={() => setExpanded(!expanded)}
        artwork={card?.cover ? <img src={card.cover} alt="" className="h-full w-full object-cover" /> : null}
        title={card?.title ?? name}
        countLabel={counts ?? (status.waiting ? line : null) ?? (status.total > 0 ? unitCount(status.total) : started)}
        badge={badge}
        action={action}
        testId="import-job-card"
      >
        {ended ? (
          <DesktopCompletedJobRow title={started} filename={name} badge={null} extra={extra} action={null} />
        ) : (
          <DesktopJobRow title={started} filename={name} badge={null} progress={progress} extra={extra} action={null} />
        )}
        {card?.children}
      </DesktopJobGroupCard>
    </li>
  );
}
