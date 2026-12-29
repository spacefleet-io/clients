// The cover of an album being imported: the one from our music library, a picture inside the files, or one from the phone.
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Check } from "lucide-react-native";
import { MobileBottomSheet, MobileSheetScrollView, useMobileSheetClose } from "@space/mobile-shell/bottom-sheet";
import { useScreenDialog } from "@space/mobile-shell/screen-watchdog";
import { MobileButton } from "@space/mobile-shell/components";
import type { ParrotImportCard, ParrotImportReview } from "@space/parrot-ingest/review";
import { colors, spacing } from "../../theme";
import { ReviewCover, reviewStyles, useAddMusicWords } from "./parts";

const Choice = ({ src, seed, label, on, onPress, testID }: { src: string; seed: string; label: string; on: boolean; onPress: () => void; testID: string }) => (
  <Pressable testID={testID} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: on }} onPress={onPress} style={styles.choice}>
    <View style={[styles.frame, on && { borderColor: colors.accent }]}>
      <ReviewCover src={src} seed={seed} size={96} />
      {on ? (
        <View style={styles.tick}>
          <Check size={14} color={colors.accentText} />
        </View>
      ) : null}
    </View>
    <Text style={[reviewStyles.muted, styles.label]}>{label}</Text>
  </Pressable>
);

const CoverChoices = ({ review, card, onChooseImage }: { review: ParrotImportReview; card: ParrotImportCard; onChooseImage: () => void }) => {
  const { t } = useAddMusicWords();
  const close = useMobileSheetClose();
  const pictures = review.picturesOf(card);
  const chosen = review.coverOf(card).picture;
  const library = card.kind === "library" ? card.found.cover : null;
  const choose = (picture: Parameters<ParrotImportReview["chooseCover"]>[1]) => {
    review.chooseCover(card, picture);
    close();
  };
  return (
    <MobileSheetScrollView contentContainerStyle={styles.sheet}>
      {library ? (
        <Choice testID="import-cover-library" src={library} seed={card.key} label={t("shell.import.cover.library")} on={chosen === null} onPress={() => choose(null)} />
      ) : null}
      <View style={reviewStyles.wrap}>
        <Text style={reviewStyles.muted}>
          {pictures?.length === 0 ? t("shell.import.cover.noPictures") : t("shell.import.cover.pictures", { n: pictures?.length ?? "…" })}
        </Text>
        {pictures ? null : <ActivityIndicator size="small" color={colors.accent} />}
      </View>
      <View style={styles.grid}>
        {pictures?.map((picture) => (
          <Choice
            key={picture.id}
            testID="import-cover-picture"
            src={picture.data}
            seed={card.key}
            label={`${picture.width} × ${picture.height}`}
            on={chosen?.id === picture.id}
            onPress={() => choose(picture)}
          />
        ))}
      </View>
      <MobileButton testID="import-cover-choose" variant="secondary" label={t("shell.import.cover.choose")} onPress={() => close(onChooseImage)} />
    </MobileSheetScrollView>
  );
};

/** `onChooseImage` runs once the sheet is gone: iOS opens no gallery over a window that is closing. */
export const CoverSheet = ({ visible, onClose, ...choices }: { visible: boolean; onClose: () => void } & React.ComponentProps<typeof CoverChoices>) => {
  const { t } = useAddMusicWords();
  useScreenDialog(visible);
  return (
    <MobileBottomSheet visible={visible} onClose={onClose} title={t("shell.import.cover.change")} testID="import-cover-sheet">
      <CoverChoices {...choices} />
    </MobileBottomSheet>
  );
};

const styles = StyleSheet.create({
  sheet: { gap: spacing.md, padding: spacing.lg },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  choice: { width: 104, gap: spacing.xs },
  frame: { width: 104, padding: 2, borderWidth: 2, borderColor: "transparent", borderRadius: 12 },
  tick: { position: "absolute", top: 8, right: 8, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  label: { textAlign: "center" },
});
