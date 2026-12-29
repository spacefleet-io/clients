import type { ReactNode } from "react";

/** One row of the account and settings pages: what it is, a line on what it does, and its control. */
export function SettingsRow({ title, body, children, testId }: { title: string; body: ReactNode; children?: ReactNode; testId?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#30363d] py-5 last:border-b-0" data-testid={testId}>
      {/* The text takes the free width and wraps, so a long description keeps the control beside it; the control
          moves under the text only on a narrow window. */}
      <div className="min-w-0 flex-1 basis-64">
        <div className="font-semibold">{title}</div>
        <p className="mt-1 text-sm text-muted-foreground">{body}</p>
      </div>
      {children}
    </div>
  );
}
