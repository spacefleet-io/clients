// The parts of a phone app's Settings that read the same in every app (REL-FAM-03): the titled card, its text, the
// language list, the error report switch and the profiles card.
import React, { useEffect, useState } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";
import { PROFILE_ACTIVITY_TEXTS, type ProfileActivity } from "@space/shared/profileTexts";
import type { ProfilesSnapshot } from "@space/shared/profileStore";
import { MobileButton, MobileErrorReportsLink, SkyCover } from "../components";
import { MobileFlag } from "../components/mobile-flag";
import { MobileChoiceList } from "../components/mobile-setup-step";
import type { ErrorReportsSetting } from "../errorReporting";
import { MOBILE_UI_LANGUAGES, useTranslation } from "../i18n";
import { scopeLogger } from "../logger";
import { useMobileShellTheme } from "../theme";

const log = scopeLogger("settings");
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const PhoneBodyText = ({ children, muted }: { children: React.ReactNode; muted?: boolean }) => {
  const { colors } = useMobileShellTheme();
  return <Text style={[styles.body, { color: muted ? colors.textMuted : colors.text }]}>{children}</Text>;
};

/** One card of rows, titled like the desktop's settings sections. */
export const PhoneSettingsSection = ({ title, children }: { title: string; children: React.ReactNode }) => {
  const { colors } = useMobileShellTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>{title.toUpperCase()}</Text>
      <SkyCover style={[styles.card, { borderColor: colors.border }]}>{children}</SkyCover>
    </View>
  );
};

export type PhoneErrorReportsChoice = {
  get: () => ErrorReportsSetting;
  subscribe: (listener: () => void) => () => void;
  set: (on: boolean) => Promise<unknown>;
};

/**
 * REL-LOG-06: off until the user turns it on here; flipping it starts or stops reporting at once. Shown only in a build
 * that can send reports (`errorReportsOffered`): one with no reporting address shows no switch (issue #2570).
 */
export const PhoneErrorReportsSwitch = ({ errorReports }: { errorReports: PhoneErrorReportsChoice }) => {
  const { t } = useTranslation();
  const [on, setOn] = useState(() => errorReports.get().errorReports);
  useEffect(() => errorReports.subscribe(() => setOn(errorReports.get().errorReports)), [errorReports]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1, gap: 4 }}>
        <PhoneBodyText>{t("settings.privacy.errorReports.title")}</PhoneBodyText>
        <PhoneBodyText muted>{t("settings.privacy.errorReports.description")}</PhoneBodyText>
        <MobileErrorReportsLink testID="settings-error-reports-link" />
      </View>
      <Switch
        accessibilityLabel={t("settings.privacy.errorReports.title")}
        value={on}
        onValueChange={(next) => {
          errorReports.set(next).catch((error: unknown) => log.warn("error_reports.save_failed", { message: messageOf(error) }));
        }}
      />
    </View>
  );
};

/**
 * UX-I18N-01: the languages, the same list as the setup's first step. UX-I18N-07: shown on this phone at once and saved
 * as the account's one language, for every app, profile and email.
 */
export const PhoneLanguageChoice = ({
  body,
  token,
  pickSignedInLanguage,
}: {
  body: string;
  token: string | null;
  pickSignedInLanguage: (token: string | null, code: string) => Promise<void>;
}) => {
  const { i18n } = useTranslation();
  return (
    <View style={{ gap: 8 }}>
      <PhoneBodyText muted>{body}</PhoneBodyText>
      <MobileChoiceList
        testID="settings-language-list"
        choices={MOBILE_UI_LANGUAGES.map((option) => ({ value: option.code, label: option.nativeName, lead: <MobileFlag code={option.code} /> }))}
        selected={i18n.language}
        onSelect={(code) => {
          pickSignedInLanguage(token, code).catch((error: unknown) => log.warn("language.save_failed", { message: messageOf(error) }));
        }}
      />
    </View>
  );
};

/** Whose profile is open, a one-tap switch and the profile manager (ACCT-PROF-01, UX-PROF-01). */
export const PhoneProfilesSection = ({
  snapshot: { profiles, activeId },
  audience,
  onOpen,
}: {
  snapshot: ProfilesSnapshot;
  audience: ProfileActivity;
  onOpen: (mode: "pick" | "manage") => void;
}) => {
  const { t } = useTranslation();
  const active = profiles.find((profile) => profile.id === activeId) ?? null;
  return (
    <PhoneSettingsSection title={t("profiles.settingsGroup")}>
      {active ? (
        <View testID="settings-profile-active">
          <PhoneBodyText muted>{t(`profiles.${PROFILE_ACTIVITY_TEXTS[audience].activeAs}`, { name: active.name })}</PhoneBodyText>
        </View>
      ) : null}
      {profiles.length > 1 ? (
        <MobileButton testID="settings-profile-switch" label={t("profiles.switch")} variant="secondary" onPress={() => onOpen("pick")} />
      ) : null}
      <MobileButton testID="settings-profiles-manage" label={t("profiles.manage")} variant="secondary" onPress={() => onOpen("manage")} />
    </PhoneSettingsSection>
  );
};

const styles = StyleSheet.create({
  body: { fontSize: 15, lineHeight: 21 },
  sectionTitle: { fontSize: 12, fontWeight: "700", letterSpacing: 1.2 },
  card: {
    backgroundColor: "rgba(22, 27, 38, 0.92)",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 16,
    gap: 16,
  },
});
