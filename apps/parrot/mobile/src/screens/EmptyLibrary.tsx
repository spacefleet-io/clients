// The empty library on the phone (PAR-EMPTY-01, UX-EMPTY-01): the computer's screen (the shared `MobileEmptyLibrary`,
// the same one Badger's phone and TV draw) with Parrot's accent and words. Its one button opens the add-music page
// (PAR-UP-17); pulling the page down refreshes the app, as on every page (PAR-REFRESH-01).
import React from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Plus } from "lucide-react-native";
import { MobileEmptyLibrary, MobileEmptyLibraryAction } from "@space/mobile-shell/components";
import { useAppRefreshScroll } from "@space/mobile-shell/pull-to-refresh";
import { useTranslation } from "@space/mobile-shell/i18n";
import { PARROT_MASCOT } from "../brand";
import { colors, spacing } from "../theme";
import type { RootStack } from "./routes";

export const EmptyLibrary = () => {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const skyScroll = useAppRefreshScroll();
  return (
    <ScrollView contentContainerStyle={styles.scroll} {...skyScroll}>
      <MobileEmptyLibrary
        kind="music"
        mascotSource={PARROT_MASCOT}
        eyebrow={t("parrot.empty.eyebrow")}
        title={t("parrot.empty.title")}
        subtitle={t("parrot.addMusic.emptySubtitle")}
        actions={
          <MobileEmptyLibraryAction
            label={t("shell.addMusic.label")}
            icon={<Plus size={16} color={colors.accentText} />}
            onPress={() => navigation.navigate("AddMusic")}
          />
        }
        steps={[
          { title: t("parrot.addMusic.emptyStep1Title"), body: t("parrot.addMusic.emptyStep1Body") },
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
