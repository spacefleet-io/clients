import { useEffect, useState } from "react";
import { CreditCard, FolderOpen, HardDrive, Info, LifeBuoy, LogOut, MessageSquare, RefreshCw, SlidersHorizontal, Smartphone, User } from "lucide-react";
import { Button, LanguageSelect, Switch } from "@space/ui";
import { CLIENT_UI_LANGUAGES } from "@space/shared/i18n";
import { useErrorReportsSetting } from "@space/error-report/react";
import {
  AccountStorageCard,
  CreditsPanel,
  DesktopSettingsShell,
  ErrorReportsLink,
  OpenSourceNotice,
  desktopFeedbackStrings,
  type DesktopSettingsGroup,
} from "@space/desktop-shell/components";
import { SettingsRow as Row } from "@space/ui/settings-row";
import { PARROT_EVEN_VOLUME_LEVELS, type ParrotEvenVolumeLevel } from "@space/parrot-core";
import type { ProfileStore } from "@space/shared/profileStore";
import type { ParrotLanguage, ParrotState } from "../../shared/ipc";
import { setEvenVolume, useEvenVolume } from "./evenVolume";
import { errorReports, errorReportsLog } from "./errorReports";
import { UPLOADS_WHILE_PLAYING_MODES, useUploadsWhilePlaying } from "./uploadsWhilePlaying";
import type { Translate } from "./i18n";
import { ProfilesSection, parrotProfilesT, useParrotCurrentProfile } from "@space/ui/profiles";
import { desktopLibraryMoves, pickLanguage } from "@space/desktop-shell/start";
import { parrotProfilesLog } from "./startApp";
import { useNewsOptIn } from "@space/desktop-shell/hooks";
import { FounderBadge } from "@space/ui/founder";
import { useParrotFounderStatus } from "./founder";
import { newsOptInText } from "@space/legal";
import { ParrotUpdateSection } from "./updates";
import { desktopTourText } from "@space/desktop-shell/tour";
import { localStorageCreditsStore, type CreditsSource } from "@space/metadata-client/credits";
import { OfflineContent, type DescribeKept } from "./OfflineContent";
import { useHiddenJobNoticesSetting } from "@space/desktop-shell/hooks";
import { notifyLanguage, notifyTexts } from "@space/notify-core/texts";
import { DownloadEverythingRow } from "./ExportJobs";
import { KeyChangeRow } from "./KeyChangeRow";
import { SETTINGS_OPENS_ON, orderSettings, type SettingsCategory } from "@space/shared/settingsOrder";
import type { AccountStorageSummary } from "@space/shared/api";
import type { StorageByTitleSource } from "@space/shared/useStorageByTitle";

/** Settings › About's data credits (META-SRC-09): main asks the lookups' metadata service; the last answer stays in localStorage. */
const creditsSource: CreditsSource = {
  load: (product, language) => window.parrot.sourceCredits(product, language),
  store: localStorageCreditsStore,
};
const noLibrary: DescribeKept = () => null;

export type ParrotSettingsSection = "account" | "general" | "offline" | "support" | "about";

/**
 * UX-SET-04: each section's place in the common order and its rail heading. General holds the language first, then
 * Even out volume, Refresh and error reports, so it sits at the language's place.
 */
const PARROT_SETTINGS: ReadonlyArray<{ id: ParrotSettingsSection; group: "account" | "app"; category: SettingsCategory }> = orderSettings(
  [
    { id: "account", group: "account", category: "account" },
    { id: "offline", group: "app", category: "downloads" },
    { id: "general", group: "app", category: "language" },
    { id: "support", group: "app", category: "help" },
    { id: "about", group: "app", category: "about" },
  ],
  (section) => section.category,
);

const SECTION_ICONS = { account: User, general: SlidersHorizontal, offline: HardDrive, support: LifeBuoy, about: Info } as const;

/** The storage used against the plan for Settings › Account (UX-SET-04, STOR-USE-01); null while loading, or without a bridge. */
const useAccountStorage = (active: boolean): AccountStorageSummary | null => {
  const [storage, setStorage] = useState<AccountStorageSummary | null>(null);
  useEffect(() => {
    const read = window.parrot?.getAccountStorage;
    if (!active || !read) return;
    let live = true;
    void read().then(
      (result) => {
        console.info(`[parrot-settings] account storage ok=${result.ok}${result.ok ? ` used=${result.value.usedBytes} apps=${result.value.apps.length}` : ` code=${result.code}`}`);
        if (live && result.ok) setStorage(result.value);
      },
      (error: unknown) => console.warn("[parrot-settings] account storage read failed", error),
    );
    return () => {
      live = false;
    };
  }, [active]);
  return storage;
};

/** STOR-USE-01: what each album takes, read when the user opens Parrot's line. */
const STORAGE_BY_ALBUM: StorageByTitleSource = {
  appId: "parrot",
  load: async () => {
    const result = await window.parrot.getStorageByAlbum();
    if (!result.ok) throw new Error(`storage by album: ${result.code}`);
    return result.value;
  },
};
const logStorageByAlbumError = (error: unknown) => console.warn("[parrot-settings] storage by album failed", error);

type SettingsPageProps = {
  t: Translate;
  email: string;
  /** The signed-in account: "Even out volume" is kept per account. */
  userId: string;
  language: ParrotLanguage;
  onState: (state: ParrotState) => void;
  onPlan: () => void;
  /** The plan dialog is open over this page: the profiles are read again once it closes (the limit follows the plan). */
  planOpen?: boolean;
  onPair: () => void;
  onFeedback: () => void;
  /** PAR-TOUR-04: "Show the tour again" goes back to Home, where the tour opens. */
  onTour: () => void;
  onRefresh: () => void;
  onSignOut: () => void;
  initialSection?: ParrotSettingsSection;
  /** The window's profile store (shared with the top bar's avatar menu); null without a bridge (a browser preview). */
  profileStore?: ProfileStore | null;
  /** The avatar menu's "Add profile": the profiles open straight on a new one, then show the list once it is saved or cancelled. */
  profilesStartWith?: "add";
  /** Settings › Manage offline content (OFFL-MANAGE-01): the name, artist and cover of a kept item, from the library (none: no library loaded). */
  describeKept?: DescribeKept;
};

/**
 * The gear's page (UX-SET-01, PAR-NAV-01): Badger's Settings layout from the shared `DesktopSettingsShell`, with the
 * categories on the left. Account holds who is signed in, the plan, pairing another device and the account's profiles
 * (ACCT-PROF-01, ACCT-PROF-02; there is no separate
 * account button or page any more); General holds the language (UX-I18N-01), Even out volume (PAR-PLAY-03), Refresh and
 * Send error reports (REL-LOG-06); Manage offline content lists what is kept on this computer, with sizes and remove
 * (OFFL-MANAGE-01); Help & feedback holds Send feedback (PAR-SUP-01) and Open log folder (UX-SUP-08); About & updates holds the version,
 * the updater's state and button and the automatic-updates switch (REL-UPD-05, REL-UPD-01; the section Badger shows
 * too), then "Show the tour again", the open-source line and the credits. Sign out sits under the rail, as in Badger.
 */
export function SettingsPage({
  t,
  email,
  userId,
  language,
  onState,
  onPlan,
  planOpen = false,
  onPair,
  onFeedback,
  onTour,
  onRefresh,
  onSignOut,
  initialSection = SETTINGS_OPENS_ON,
  profileStore = null,
  profilesStartWith,
  describeKept = noLibrary,
}: SettingsPageProps) {
  const [section, setSection] = useState<ParrotSettingsSection>(initialSection);
  const [libraryMoves] = useState(() => desktopLibraryMoves(window.parrot));
  const [query, setQuery] = useState("");
  // REL-LOG-06: undefined = no bridge (browser/tests) → row hidden; null = loading.
  const { value: errorReportsOn, set: setErrorReportsOn } = useErrorReportsSetting(errorReports, errorReportsLog);
  // UX-NOTICE-06: system notification for an import or export that ends while the window is hidden; on by default.
  const hiddenJobNotices = useHiddenJobNoticesSetting(window.parrot?.hiddenJobNotices);
  const hiddenJobsText = notifyTexts[notifyLanguage(language)].system;
  // PAR-PLAY-03 item 2: off by default; the level picker shows only while it is on. The listening profile's (ACCT-SQUAD-03).
  const { profile } = useParrotCurrentProfile(profileStore);
  const evenVolume = useEvenVolume(userId, profile);
  // PAR-UP-15: what imports do while a song plays on this computer.
  const uploadsWhilePlaying = useUploadsWhilePlaying();
  // ACCT-NEWS-01: News emails on or off, saved on the account.
  const news = useNewsOptIn(window.parrot);
  const founder = useParrotFounderStatus(window.parrot, userId);
  const newsText = newsOptInText(language);
  const storage = useAccountStorage(section === "account");
  // The common order (UX-SET-04): Account first, then the app's own sections; a heading per run of one group.
  const groups = PARROT_SETTINGS.reduce<DesktopSettingsGroup<ParrotSettingsSection>[]>((list, { id, group }) => {
    const entry = { id, label: t(`settings.section.${id}`), icon: SECTION_ICONS[id] };
    const last = list[list.length - 1];
    if (last?.id === group) last.sections.push(entry);
    else list.push({ id: group, label: t(`settings.group.${group}`), sections: [entry] });
    return list;
  }, []);

  return (
    <div data-testid="settings-page">
      <DesktopSettingsShell
        title={t("settings.title")}
        subtitle={t("settings.subtitle")}
        groups={groups}
        activeSection={section}
        onSelect={setSection}
        query={query}
        onQueryChange={setQuery}
        labels={{ navAria: t("settings.navAria"), searchPlaceholder: t("settings.search"), noResults: t("settings.noResults") }}
        sectionDescription={t(`settings.desc.${section}`)}
        railFooter={
          <Button
            type="button"
            variant="ghost"
            className="mt-4 w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
            onClick={onSignOut}
            data-testid="settings-sign-out"
          >
            <LogOut className="h-4 w-4" aria-hidden />
            {t("library.signOut")}
          </Button>
        }
      >
        <div className="max-w-2xl">
          {section === "account" ? (
            <>
              <p className="mb-2 text-sm text-muted-foreground" data-testid="account-email">
                {t("account.signedInAs", { email })}
              </p>
              {/* WAIT-FOUND-04: "Founder 🎫 · since the waitlist, {date}" for a founder. */}
              <FounderBadge language={language} status={founder.status} className="mb-2" />
              <Row title={t("library.plan")} body={t("account.planBody")}>
                <Button variant="outline" onClick={onPlan} data-testid="library-plan">
                  <CreditCard className="mr-2 size-4" aria-hidden />
                  {t("library.plan")}
                </Button>
              </Row>
              {/* UX-SET-04: the storage used against the plan, one line per app, on the page Settings opens on. */}
              {storage ? (
                <div className="mb-4 rounded-lg border border-border p-4" data-testid="account-storage">
                  <AccountStorageCard data={storage} locale={language} onUpgrade={onPlan} byTitle={STORAGE_BY_ALBUM} onByTitleError={logStorageByAlbumError} />
                </div>
              ) : null}
              <Row title={t("library.pairDevice")} body={t("account.pairBody")}>
                <Button variant="outline" onClick={onPair} data-testid="library-pair-device">
                  <Smartphone className="mr-2 size-4" aria-hidden />
                  {t("library.pairDevice")}
                </Button>
              </Row>
              {/* ACCT-KEYCHG-01: replace the media library key, with every media file re-sealed first (STOR-RESEAL-01). */}
              <KeyChangeRow language={language} onState={onState} />
              {/* ACCT-EXPORT-01: every song as plain music files in a folder the user picks. */}
              <DownloadEverythingRow t={t} language={language} />
              {news.value !== undefined ? (
                <Row title={newsText.news} body={newsText.newsHint}>
                  <Switch
                    aria-label={newsText.news}
                    data-testid="settings-news-switch"
                    checked={news.value === true}
                    disabled={news.value === null || news.saving}
                    onCheckedChange={news.set}
                  />
                </Row>
              ) : null}
              {/* No bridge (a browser preview) → no profiles: the token that asks for them lives in main. */}
              {profileStore ? (
                <ProfilesSection store={profileStore} moves={libraryMoves} t={parrotProfilesT(language)} log={parrotProfilesLog} planOpen={planOpen} startWith={profilesStartWith} />
              ) : null}
            </>
          ) : section === "general" ? (
            <>
              <Row title={t("library.language")} body={t("settings.languageBody")}>
                {/* The language can change at any time after setup (UX-I18N-01); the screen follows at once and the
                    account takes it, for every app, profile and email (UX-I18N-07). */}
                <LanguageSelect
                  className="h-9 w-48"
                  ariaLabel={t("library.language")}
                  value={language}
                  testId="library-language"
                  languages={CLIENT_UI_LANGUAGES}
                  onChange={(code) => void pickLanguage(window.parrot, code).then(onState)}
                />
              </Row>
              <Row title={t("library.refresh")} body={t("settings.refreshBody")}>
                <Button variant="outline" onClick={onRefresh} data-testid="library-refresh">
                  <RefreshCw className="mr-2 size-4" aria-hidden />
                  {t("library.refresh")}
                </Button>
              </Row>
              <Row title={t("settings.evenVolume")} body={t("settings.evenVolumeBody")}>
                <Switch
                  aria-label={t("settings.evenVolume")}
                  data-testid="settings-even-volume-switch"
                  checked={evenVolume.on}
                  onCheckedChange={(on) => setEvenVolume(userId, profile, { ...evenVolume, on })}
                />
              </Row>
              {evenVolume.on ? (
                <Row title={t("settings.evenVolumeLevel")} body={t("settings.evenVolumeLevelBody")}>
                  <select
                    className="h-9 rounded-md border border-border bg-background px-2 text-sm"
                    aria-label={t("settings.evenVolumeLevel")}
                    value={evenVolume.level}
                    data-testid="settings-even-volume-level"
                    onChange={(event) => setEvenVolume(userId, profile, { ...evenVolume, level: event.target.value as ParrotEvenVolumeLevel })}
                  >
                    {PARROT_EVEN_VOLUME_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {t(`settings.evenVolumeLevels.${level}`)}
                      </option>
                    ))}
                  </select>
                </Row>
              ) : null}
              {uploadsWhilePlaying.value !== undefined ? (
                <Row title={t("settings.uploadsWhilePlaying")} body={t("settings.uploadsWhilePlayingBody")}>
                  <select
                    className="h-9 rounded-md border border-border bg-background px-2 text-sm"
                    aria-label={t("settings.uploadsWhilePlaying")}
                    value={uploadsWhilePlaying.value?.mode ?? ""}
                    disabled={uploadsWhilePlaying.value === null}
                    data-testid="settings-uploads-while-playing"
                    onChange={(event) => {
                      const mode = UPLOADS_WHILE_PLAYING_MODES.find((entry) => entry === event.target.value);
                      if (mode) uploadsWhilePlaying.set(mode);
                    }}
                  >
                    {UPLOADS_WHILE_PLAYING_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode === uploadsWhilePlaying.value?.recommended
                          ? t("settings.uploadsWhilePlaying.recommended", { mode: t(`settings.uploadsWhilePlaying.${mode}`) })
                          : t(`settings.uploadsWhilePlaying.${mode}`)}
                      </option>
                    ))}
                  </select>
                </Row>
              ) : null}
              {errorReportsOn !== undefined ? (
                <Row
                  title={t("settings.errorReports")}
                  body={
                    <>
                      {t("settings.errorReportsBody")}{" "}
                      <ErrorReportsLink language={language} label={t("settings.errorReportsLink")} testId="settings-error-reports-link" />
                    </>
                  }
                >
                  <Switch
                    aria-label={t("settings.errorReports")}
                    data-testid="settings-error-reports-switch"
                    checked={errorReportsOn === true}
                    disabled={errorReportsOn === null}
                    onCheckedChange={setErrorReportsOn}
                  />
                </Row>
              ) : null}
              {hiddenJobNotices.value !== undefined ? (
                <Row title={hiddenJobsText.hiddenJobsSetting} body={hiddenJobsText.hiddenJobsHint}>
                  <Switch
                    aria-label={hiddenJobsText.hiddenJobsSetting}
                    data-testid="settings-hidden-job-notices-switch"
                    checked={hiddenJobNotices.value === true}
                    disabled={hiddenJobNotices.value === null}
                    onCheckedChange={hiddenJobNotices.set}
                  />
                </Row>
              ) : null}
            </>
          ) : section === "offline" ? (
            <OfflineContent t={t} language={language} describe={describeKept} />
          ) : section === "support" ? (
            <>
              <Row title={t("library.feedback")} body={t("settings.feedbackBody")}>
                <Button variant="outline" onClick={onFeedback} data-testid="library-feedback">
                  <MessageSquare className="mr-2 size-4" aria-hidden />
                  {t("library.feedback")}
                </Button>
              </Row>
              <Row title={desktopFeedbackStrings[language].logFolder} body={desktopFeedbackStrings[language].logFolderBody}>
                <Button
                  variant="outline"
                  disabled={!window.parrot?.openLogFolder}
                  onClick={() => {
                    const open = window.parrot?.openLogFolder;
                    if (!open) return;
                    void open().then((result) => {
                      if (!result.ok) console.warn(`[settings] could not open the log folder ${result.path}: ${result.error ?? ""}`);
                    });
                  }}
                  data-testid="settings-open-log-folder"
                >
                  <FolderOpen className="mr-2 size-4" aria-hidden />
                  {desktopFeedbackStrings[language].logFolder}
                </Button>
              </Row>
            </>
          ) : (
            <>
              <ParrotUpdateSection language={language} />
              <div className="mt-4">
                <Row title={desktopTourText(language, "showAgain")} body={desktopTourText(language, "showAgainBody", { app: "Parrot" })}>
                  <Button variant="outline" onClick={onTour} data-testid="settings-show-tour">
                    {desktopTourText(language, "showAgain")}
                  </Button>
                </Row>
              </div>
              {/* Third-party code shipped in the app, with its licence (Apache-2.0 attribution of the ALAC decoder), then the
                  outside data sources (UX-SET-02): the app's one credits place, opened by its own GPL-3.0 line and source
                  link (UX-SET-03). */}
              <Row
                title={t("settings.openSource")}
                body={
                  <>
                    <OpenSourceNotice language={language} product="parrot" />
                    <span className="mt-2 block">{t("settings.openSourceBody")}</span>
                  </>
                }
                testId="settings-open-source"
              />
              <CreditsPanel language={language} product="parrot" source={creditsSource} />
            </>
          )}
        </div>
      </DesktopSettingsShell>
    </div>
  );
}
