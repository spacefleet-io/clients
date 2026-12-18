// The empty library on the phone (PAR-EMPTY-01, UX-EMPTY-01): the computer's screen (the shared `MobileEmptyLibrary`,
// the same one Badger's phone and TV draw) with Parrot's accent and words. A phone adds no music, so its one button
// opens the download page of Parrot for computer; pulling the page down refreshes the app, as on every page
// (PAR-REFRESH-01).
import React from "react";
import { Linking, ScrollView, StyleSheet } from "react-native";
import { Download } from "lucide-react-native";
import { MobileEmptyLibrary, MobileEmptyLibraryAction } from "@space/mobile-shell/components";
import { useAppRefreshScroll } from "@space/mobile-shell/pull-to-refresh";
import { useTranslation } from "@space/mobile-shell/i18n";
import { websiteUrl } from "@space/shared/websiteLinks";
import { PARROT_MASCOT } from "../brand";
import { colors, spacing } from "../theme";

export const EmptyLibrary = () => {
  const { t, i18n } = useTranslation();
  const skyScroll = useAppRefreshScroll();
  return (
    <ScrollView contentContainerStyle={styles.scroll} {...skyScroll}>
      <MobileEmptyLibrary
        kind="music"
        mascotSource={PARROT_MASCOT}
        eyebrow={t("parrot.empty.eyebrow")}
        title={t("parrot.empty.title")}
        subtitle={t("parrot.empty.subtitle")}
        actions={
          <MobileEmptyLibraryAction
            label={t("parrot.empty.getDesktop")}
            icon={<Download size={16} color={colors.accentText} />}
            onPress={() => void Linking.openURL(websiteUrl("downloads", i18n.language)).catch(() => undefined)}
          />
        }
        steps={[
          { title: t("parrot.empty.step1Title"), body: t("parrot.empty.step1Body") },
          { title: t("parrot.empty.step2Title"), body: t("parrot.empty.step2Body") },
          { title: t("parrot.empty.step3Title"), body: t("parrot.empty.step3Body") },
        ]}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.xl },
});
