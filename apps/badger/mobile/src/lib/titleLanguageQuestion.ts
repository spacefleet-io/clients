/**
 * When Badger asks "How should titles appear?" (ACCT-PROF-03): once per ACCOUNT, at first setup, for an account whose
 * main profile was created since the question exists and that never answered it, on any profile
 * (`needsAccountTitleLanguageQuestion`); accounts from before are never asked. The phone's first setup asks it as a
 * numbered step after the key and "Who's watching?"; otherwise (the TV) the navigator shows it on its own screen
 * right after the profile is picked. The answer is the account's option, shared by every profile and device.
 */
import type { TitleLanguage } from "@space/shared/titleLanguage";
import { needsAccountTitleLanguageQuestion } from "@space/shared/titleSets";
import type { ProfilesSnapshot } from "@space/shared/profileStore";
import {
  getAccountTitleLanguageRead,
  setAccountTitleLanguage,
  useAccountTitleLanguageRead,
  type AccountTitleLanguageRead,
} from "./accountTitleLanguage";
import { profileStore, useProfiles } from "./profiles/profileStore";

/**
 * Saves the answer (setup step or standalone screen, phone and TV) as the account's option, even when it is the
 * preselected default the screen already shows (UX-SETUP-09), so the question is not asked again.
 */
export const answerTitleLanguage = (titleLanguage: TitleLanguage): void => {
  setAccountTitleLanguage(titleLanguage);
};

/**
 * True when the account must answer; null while that is not known yet (the account's profiles not listed, or the
 * library's settings not read).
 */
export const accountNeedsTitleLanguage = (snapshot: Pick<ProfilesSnapshot, "profiles">, answer: AccountTitleLanguageRead | null): boolean | null => {
  const main = snapshot.profiles.find(({ isMain }) => isMain) ?? snapshot.profiles[0];
  if (!main || answer === null) return null;
  return needsAccountTitleLanguageQuestion(main, answer.value, answer.profiles);
};

/**
 * The phone setup's check (`askTitleLanguageInSetup`): counted while not known yet, so a new account's setup says
 * "step 1 of 4" at the key and keeps that count once its settings are read.
 */
export const titleLanguageAskedInSetup = (): boolean => accountNeedsTitleLanguage(profileStore.getSnapshot(), getAccountTitleLanguageRead()) !== false;

/** The navigator's standalone question: shown only once known to be needed. */
export const useTitleLanguageQuestion = (): boolean => accountNeedsTitleLanguage(useProfiles(), useAccountTitleLanguageRead()) === true;
