import { useEffect, useState } from "react";
import type { LibraryTitleFacts } from "@space/shared/libraryFacets";
import { useLibraryActions } from "@/lib/libraryContext";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "title-facts" });

/**
 * LIB-LOAD-02: the people, qualities and languages of every title, read only while `enabled` (the search palette is
 * open, the library is being filtered) and again when `media` changes. `null` until the first answer; a failed read
 * keeps the last one.
 */
export const useTitleFacts = (enabled: boolean, media: readonly unknown[]): ReadonlyMap<string, LibraryTitleFacts> | null => {
  const { listTitleFacts } = useLibraryActions();
  const [facts, setFacts] = useState<ReadonlyMap<string, LibraryTitleFacts> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const startedAt = performance.now();
    listTitleFacts().then(
      (rows) => {
        log.info({ titles: rows.length, durationMs: Math.round(performance.now() - startedAt) }, "title facts read");
        if (current) setFacts(new Map(rows.map((row) => [row.mediaId, row])));
      },
      (error: unknown) => log.warn({ error: error instanceof Error ? error.message : String(error) }, "title facts could not be read"),
    );
    return () => {
      current = false;
    };
  }, [enabled, media, listTitleFacts]);
  return facts;
};
