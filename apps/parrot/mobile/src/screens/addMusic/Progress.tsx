// The imports under way on the phone (PAR-UP-17), in Parrot's words: the shared card and the line that opens this page.
import React from "react";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { ChevronRight } from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import { ImportCard, ImportStatusRow, type ImportWords } from "@space/mobile-upload/import-card";
import { importWordsOf } from "@space/mobile-upload/import-words";
import { importFailureReason } from "@space/shared/importFailure";
import type { AddMusicAccount, AddMusicBatch } from "../../lib/addMusicAccount";
import { useAddMusicFlow, useAddMusicUploads } from "../../state/addMusic";
import { colors } from "../../theme";
import type { RootStack } from "../routes";
import { useAddMusicWords } from "./parts";

const useImportWords = (): ImportWords => {
  const { t, i18n } = useTranslation();
  return importWordsOf({ t, language: i18n.language, own: "parrot.addMusic", retry: t("shell.jobs.song.retry"), reasonOf: importFailureReason });
};

export const MusicImportCard = ({ batch, account }: { batch: AddMusicBatch; account: AddMusicAccount }) => (
  <ImportCard testID="add-music" batch={batch} words={useImportWords()} actions={account} />
);

/** The line over Home and Library while music is being added: it opens the add-music page. Nothing the rest of the time. */
export const AddMusicStatusRow = () => {
  const { t, many } = useAddMusicWords();
  const words = useImportWords();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const flow = useAddMusicFlow();
  const { batches } = useAddMusicUploads();
  const reading = flow.step === "reading" ? (flow.total > 0 ? many("import.scanningCount", flow.total, { done: flow.done, total: flow.total }) : t("shell.import.scanning")) : null;
  return (
    <ImportStatusRow
      testID="add-music"
      batches={batches}
      words={words}
      before={flow.step === "review" ? t("shell.import.review.ready") : reading}
      icon={<ChevronRight size={18} color={colors.textMuted} />}
      onPress={() => navigation.navigate("AddMusic")}
    />
  );
};
