/** How long the window's first screen waits for the server: past it, what this computer kept is shown (OFFL-NET-01). */
const LAUNCH_WAIT_MS = 2000;

/**
 * Checks the kept session with the server once per launch. The window waits for the answer, but not for long: on a
 * network that accepts and never answers it opens from what is kept, and the check runs on.
 */
export const createSessionCheck = (options: {
  /** Never rejects. True when the answer changed what the window must show: the session refused, or the key forgotten. */
  check: () => Promise<boolean>;
  /** The window was already open when such an answer came: it must read its state again. */
  showAgain: () => void;
}) => {
  let waited: Promise<void> | null = null;

  const launch = async () => {
    const { promise: limit, resolve } = Promise.withResolvers<"late">();
    const timer = setTimeout(() => resolve("late"), LAUNCH_WAIT_MS);
    const checked = options.check();
    if ((await Promise.race([checked, limit])) === "late") {
      void checked.then((changed) => {
        if (changed) options.showAgain();
      });
    }
    clearTimeout(timer);
  };

  return {
    ready: (): Promise<void> => (waited ??= launch()),
    /** A fresh sign-in needs no check. */
    skip: () => {
      waited = Promise.resolve();
    },
  };
};
