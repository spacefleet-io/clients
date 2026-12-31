// Adding music from the phone (PAR-UP-17): pick songs or a folder, check what was found, and follow what is being sent.
// The pick and the imports belong to the account (`state/addMusic`), so leaving this page stops nothing.
import React from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { FileMusic, FolderOpen } from "lucide-react-native";
import { MobileButton } from "@space/mobile-shell/components";
import { KeyboardAvoidingForm } from "@space/mobile-shell/keyboard";
import { scopeLogger } from "@space/mobile-shell/logger";
import { useAddMusic, useAddMusicFlow, useAddMusicUploads } from "../state/addMusic";
import { useManage } from "../state/manage";
import { colors, spacing } from "../theme";
import { ImportReview } from "./addMusic/ImportReview";
import { useAddMusicWords } from "./addMusic/parts";
import { MusicImportCard } from "./addMusic/Progress";
import { QuotaGate } from "./addMusic/QuotaGate";
import { PageBackButton, usePageBottom, usePageTop } from "./pageBack";
import type { RootStack } from "./routes";
import { Body, ErrorText, Title } from "./ui";

const log = scopeLogger("add-music");

const PickPage = () => {
  const { t, many } = useAddMusicWords();
  const { notify } = useManage();
  const account = useAddMusic();
  const flow = useAddMusicFlow();
  const { batches } = useAddMusicUploads();
  const top = usePageTop();
  const bottom = usePageBottom();
  const pick = (kind: "files" | "folder") =>
    account?.pick(kind).catch((error: unknown) => {
      log.warn("add_music.pick_failed", { kind, error: String(error) });
      notify(t("shell.addMusic.scanFailed"), "error");
    });
  return (
    <ScrollView contentContainerStyle={[styles.page, { paddingTop: top, paddingBottom: spacing.xl + bottom }]}>
      <Title>{t("shell.addMusic.title")}</Title>
      {flow.step === "reading" ? (
        <View style={styles.reading} testID="add-music-reading">
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.readingText}>
            {flow.total > 0 ? many("import.scanningCount", flow.total, { done: flow.done, total: flow.total }) : t("shell.import.scanning")}
          </Text>
          <MobileButton testID="add-music-stop-reading" variant="secondary" label={t("shell.import.review.cancel")} onPress={() => account?.flow.stopReading()} />
        </View>
      ) : (
        <>
          <Body muted>{t("shell.addMusic.emptySubtitle")}</Body>
          {flow.step === "idle" && flow.problem ? <ErrorText>{t(flow.problem === "library" ? "parrot.addMusic.libraryClosed" : "shell.addMusic.scanFailed")}</ErrorText> : null}
          <MobileButton
            testID="add-music-files"
            label={t("shell.addMusic.browseFiles")}
            leading={<FileMusic size={18} color={colors.accentText} />}
            disabled={!account}
            onPress={() => void pick("files")}
          />
          <MobileButton
            testID="add-music-folder"
            variant="secondary"
            label={t("shell.addMusic.browseFolders")}
            leading={<FolderOpen size={18} color={colors.text} />}
            disabled={!account}
            onPress={() => void pick("folder")}
          />
        </>
      )}
      {account ? batches.map((batch) => <MusicImportCard key={batch.id} batch={batch} account={account} />) : null}
    </ScrollView>
  );
};

export const AddMusicScreen = ({ navigation }: NativeStackScreenProps<RootStack, "AddMusic">) => {
  const account = useAddMusic();
  const flow = useAddMusicFlow();
  const back = <PageBackButton onPress={() => navigation.goBack()} />;
  if (account && flow.step === "review") {
    const { review } = flow;
    const close = () => account.flow.closeReview();
    return (
      <KeyboardAvoidingForm style={styles.fill}>
        <QuotaGate scan={review.scan} calls={review.calls} onCancel={close} backButton={back}>
          {(leftOut) => <ImportReview review={review} leftOut={leftOut} onDone={close} />}
        </QuotaGate>
      </KeyboardAvoidingForm>
    );
  }
  return (
    <View style={styles.fill}>
      <PickPage />
      {back}
    </View>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { paddingHorizontal: spacing.lg, gap: spacing.md },
  reading: { gap: spacing.md, paddingVertical: spacing.xl },
  readingText: { color: colors.textMuted, fontSize: 15, textAlign: "center" },
});
