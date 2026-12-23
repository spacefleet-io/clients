import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LoadingScreen } from "@/components/LoadingScreen";
import { type TitleLanguage } from "@space/shared/titleLanguage";
import { needsAccountTitleLanguageQuestion, TITLE_LANGUAGE_SETTING_KEY } from "@space/shared/titleSets";
import { useLibraryActions, useLibraryShell } from "@/lib/libraryContext";
import { useProfiles } from "@/lib/profileStore";
import { profileSettingsOf } from "@/lib/titleSetsDisplay";
import { notifyError } from "@/lib/notify";
import { settleTitleQuestion, useSetupRunState } from "@/lib/titleLanguageSetup";
import { rendererLogger } from "@/logger";
import TitleLanguageQuestion from "./TitleLanguageQuestion";

const log = rendererLogger.child({ scope: "title-language" });

/**
 * ACCT-PROF-03: once the open library's settings are read, an account that must answer "How should titles appear?"
 * (`needsAccountTitleLanguageQuestion`: main profile created since the question exists, never answered on any app,
 * on any profile) sees it before the app, ONCE for the whole account. The answer is the account-wide library setting
 * `title_language_v2`, so the phone and the TV see it at once and never ask.
 */
export default function TitleLanguageGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const profiles = useProfiles();
  const { loading, error, datasetStatus, homePartShown } = useLibraryShell();
  const { getSharedSetting, setSharedSetting } = useLibraryActions();
  // The step shown, read from the run's state so it follows the run (counted 3 once "Your profile" was answered).
  const { titleStep } = useSetupRunState();
  const [answered, setAnswered] = useState(false);

  const main = profiles.profiles.find((candidate) => candidate.isMain) ?? null;
  // `playback` comes with the library opened for changes (LIB-LOAD-01): the answer is saved there, and another device may
  // have answered already.
  const ready = !loading && datasetStatus.core && datasetStatus.playback && !error;
  const answerRow = getSharedSetting(TITLE_LANGUAGE_SETTING_KEY);
  const unanswered =
    !!main &&
    (ready || homePartShown) &&
    !answered &&
    needsAccountTitleLanguageQuestion(
      main,
      answerRow?.value,
      profiles.profiles.map((profile) => profileSettingsOf(getSharedSetting, profile))
    );
  const ask = ready && unanswered;
  const settledWithoutAsking = !!main && (ready || !!error) && !ask && !answered;

  useEffect(() => {
    // Not needed for this account (an older account, or answered on another app): the setup counts on without it.
    if (settledWithoutAsking) settleTitleQuestion(false);
  }, [settledWithoutAsking]);

  useEffect(() => {
    if (ask && main) log.info({ mainProfileId: main.id, createdAt: main.createdAt }, "title language question shown");
  }, [ask, main]);

  // LIB-SYNC-29: the answer needs the whole library; Home is not shown first only to be covered by the question.
  if (homePartShown && unanswered) return <LoadingScreen label={t("app.loading")} />;
  if (!ask || !main) return <>{children}</>;
  const answer = async (choice: TitleLanguage) => {
    log.info({ choice }, "title language answered");
    setAnswered(true);
    settleTitleQuestion(true);
    try {
      await setSharedSetting(TITLE_LANGUAGE_SETTING_KEY, choice);
    } catch (err) {
      log.warn({ choice, err: String(err) }, "title language answer not saved");
      notifyError(err instanceof Error ? err.message : String(err));
      setAnswered(false);
    }
  };
  return <TitleLanguageQuestion step={titleStep} onAnswer={(choice) => void answer(choice)} />;
}
