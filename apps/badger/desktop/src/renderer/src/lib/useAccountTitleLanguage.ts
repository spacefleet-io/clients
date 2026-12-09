/**
 * ACCT-PROF-03: "How should titles appear?" is ONE value for the whole account, the synced library setting
 * `title_language_v2` (never profile-prefixed). Until it is written, the main profile's answer from before it was
 * account-wide stands in, else "app" (`accountTitleLanguage`, no migration write).
 */
import { useCallback } from "react";
import type { TitleLanguage } from "@space/shared/titleLanguage";
import { TITLE_LANGUAGE_SETTING_KEY } from "@space/shared/titleSets";
import { useLibraryActions } from "@/lib/libraryContext";
import { notifyError } from "@/lib/notify";
import { rendererLogger } from "@/logger";
import { useProfiles } from "@/lib/profileStore";
import { accountTitleOptionOf, profileSettingsOf } from "@/lib/titleSetsDisplay";

const log = rendererLogger.child({ scope: "title-sets" });

export const useAccountTitleLanguage = (): { option: TitleLanguage; setOption: (next: TitleLanguage) => Promise<void> } => {
  const { getSharedSetting, setSharedSetting } = useLibraryActions();
  const profiles = useProfiles();
  const main = profiles.profiles.find((profile) => profile.isMain) ?? null;
  const option = accountTitleOptionOf(
    { [TITLE_LANGUAGE_SETTING_KEY]: getSharedSetting(TITLE_LANGUAGE_SETTING_KEY) ?? undefined },
    main ? profileSettingsOf(getSharedSetting, main) : null
  );
  const setOption = useCallback(
    async (next: TitleLanguage) => {
      try {
        await setSharedSetting(TITLE_LANGUAGE_SETTING_KEY, next);
        log.info({ option: next }, "library.titleSets.optionChanged");
      } catch (err) {
        log.warn({ option: next, err: String(err) }, "library.titleSets.optionNotSaved");
        notifyError(err instanceof Error ? err.message : String(err));
      }
    },
    [setSharedSetting]
  );
  return { option, setOption };
};
