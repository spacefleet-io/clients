// The phone's one manual refresh (PAR-REFRESH-01): pulling down any page reads again everything the app shows from the
// server, at once: the library (with the session and plays other devices saved in it, PAR-HOME-02), the account's
// profiles and the account itself (access, language). One part failing (offline, a slow server) never stops the
// others, and the refresh never throws: the pull's spinner always ends.

export type AppRefreshPart = { name: string; run: () => Promise<unknown> };

export type AppRefreshOutcome = { name: string; ok: boolean; ms: number; error?: string };

type Log = (event: string, details: Record<string, unknown>) => void;

export const runAppRefresh = async (parts: AppRefreshPart[], log: Log): Promise<AppRefreshOutcome[]> => {
  const startedAt = Date.now();
  log("app_refresh.start", { parts: parts.map((part) => part.name).join(",") });
  const outcomes = await Promise.all(
    parts.map(async ({ name, run }): Promise<AppRefreshOutcome> => {
      const partStartedAt = Date.now();
      try {
        await run();
        const outcome = { name, ok: true, ms: Date.now() - partStartedAt };
        log("app_refresh.part", { ...outcome });
        return outcome;
      } catch (error) {
        const outcome = { name, ok: false, ms: Date.now() - partStartedAt, error: error instanceof Error ? error.message : String(error) };
        log("app_refresh.part", { ...outcome });
        return outcome;
      }
    }),
  );
  log("app_refresh.done", { ms: Date.now() - startedAt, failed: outcomes.filter((outcome) => !outcome.ok).map((outcome) => outcome.name).join(",") });
  return outcomes;
};
