import { useSignOutWithKeyCheck as useSharedSignOutWithKeyCheck } from "@space/desktop-shell/start";
import { parrotStartApp } from "./startApp";

/** The shared Sign out with its saved-key question (ACCT-DEV-03) as Parrot. */
export const useSignOutWithKeyCheck = (options: Omit<Parameters<typeof useSharedSignOutWithKeyCheck>[0], "app">) =>
  useSharedSignOutWithKeyCheck({ app: parrotStartApp, ...options });
