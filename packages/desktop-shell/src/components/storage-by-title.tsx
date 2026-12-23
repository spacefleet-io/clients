import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { StorageByTitleView } from "@space/shared/useStorageByTitle";
import type { AccountStorageCardStrings } from "./account-storage-card-strings";

const BUTTON =
  "rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted";

/** The row of the app that can name its titles: the whole row opens and closes the list (STOR-USE-01). */
export const StorageByTitleToggle = ({
  open,
  label,
  onToggle,
  children,
}: {
  open: boolean;
  label: string;
  onToggle: () => void;
  children: ReactNode;
}) => {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={label}
      title={label}
      data-testid="account-storage-by-title-toggle"
      className="flex w-full items-center gap-3 rounded-md text-left transition hover:bg-muted/50"
    >
      {children}
      <Chevron className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
};

/** What each title takes, biggest first, then everything that belongs to no single title: the lines add up to the app's figure. */
export const StorageByTitleList = ({
  view,
  text,
  size,
}: {
  view: StorageByTitleView;
  text: AccountStorageCardStrings;
  size: (bytes: number) => string;
}) => {
  if (view.phase === "closed") return null;
  return (
    <div className="space-y-1.5 border-l border-border py-1 pl-3 text-xs" data-testid="account-storage-by-title">
      {view.phase === "loading" ? (
        <div className="text-muted-foreground" role="status">
          {text.titlesLoading}
        </div>
      ) : null}
      {view.phase === "failed" ? (
        <div className="flex items-center justify-between gap-3" role="alert">
          <span className="text-muted-foreground">{text.titlesFailed}</span>
          <button type="button" onClick={view.retry} className={BUTTON}>
            {text.titlesRetry}
          </button>
        </div>
      ) : null}
      {view.titles.map((title) => (
        <div key={title.id} className="flex items-baseline gap-3" data-testid="account-storage-title">
          <span className="min-w-0 flex-1 truncate text-foreground" title={title.title}>
            {title.title}
            {title.detail ? <span className="text-muted-foreground"> · {title.detail}</span> : null}
          </span>
          <span className="shrink-0 text-right text-foreground">{size(title.usedBytes)}</span>
        </div>
      ))}
      {view.hasMore ? (
        <button type="button" onClick={view.showMore} className={BUTTON}>
          {text.titlesMore}
        </button>
      ) : null}
      {view.otherBytes > 0 ? (
        <div className="flex items-baseline gap-3" data-testid="account-storage-everything-else">
          <span className="min-w-0 flex-1 text-foreground">
            {text.everythingElse}
            <span className="block text-muted-foreground">{text.everythingElseHint}</span>
          </span>
          <span className="shrink-0 text-right text-foreground">{size(view.otherBytes)}</span>
        </div>
      ) : null}
    </div>
  );
};
