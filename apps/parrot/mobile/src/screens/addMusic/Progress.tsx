// The imports under way on the phone (PAR-UP-17): how far each is, what holds it back and what the user can do about it.
import React from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { ChevronRight } from "lucide-react-native";
import { importFailureReason } from "@space/shared/importFailure";
import type { AddMusicAccount, AddMusicBatch } from "../../lib/addMusicAccount";
import { useAddMusicFlow, useAddMusicUploads } from "../../state/addMusic";
import { colors, spacing } from "../../theme";
import type { RootStack } from "../routes";
import { dotted, PillButton, reviewStyles, useAddMusicWords } from "./parts";

const HOLD_TEXT = {
  wifi: "parrot.addMusic.holdWifi",
  connection: "parrot.addMusic.holdConnection",
  quota: "parrot.addMusic.holdQuota",
  paused: "parrot.addMusic.holdPaused",
  "sign-in": "parrot.addMusic.holdSignIn",
} as const satisfies Record<NonNullable<AddMusicBatch["hold"]>, string>;

/** One line on where an import stands. */
const useBatchLine = () => {
  const { t, many, size } = useAddMusicWords();
  return (batch: AddMusicBatch): string => {
    if (batch.ended) {
      return dotted(batch.done > 0 ? many("jobs.counts.added", batch.done) : null, batch.setAside.length > 0 ? many("jobs.counts.failed", batch.setAside.length) : null);
    }
    if (batch.sentBytes >= batch.bytes) return t("shell.import.publishing");
    return t("shell.import.uploading", { done: batch.done, total: batch.total, doneSize: size(batch.sentBytes), totalSize: size(batch.bytes) });
  };
};

const Bar = ({ batch }: { batch: AddMusicBatch }) => (
  <View style={styles.track}>
    <View style={[styles.fill, { width: `${batch.bytes > 0 ? Math.min(100, (batch.sentBytes / batch.bytes) * 100) : 0}%` }]} />
  </View>
);

/** Why songs were set aside, each reason with its count: never a raw error (UX-JOBS-03). */
const failures = (batch: AddMusicBatch) => {
  const counts = new Map<string, number>();
  for (const item of batch.setAside) {
    const reason = importFailureReason(item.error ?? "");
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts];
};

export const ImportCard = ({ batch, account }: { batch: AddMusicBatch; account: AddMusicAccount }) => {
  const { t, many } = useAddMusicWords();
  const line = useBatchLine();
  const stop = () =>
    Alert.alert(t("parrot.addMusic.stopTitle"), t("parrot.addMusic.stopBody"), [
      { text: t("parrot.addMusic.stopKeep"), style: "cancel" },
      { text: t("parrot.addMusic.stopConfirm"), style: "destructive", onPress: () => void account.remove(batch.id) },
    ]);
  return (
    <View style={reviewStyles.card} testID="add-music-import">
      <Text style={reviewStyles.name} testID="add-music-import-line">
        {line(batch)}
      </Text>
      {batch.ended ? null : <Bar batch={batch} />}
      {batch.hold ? (
        <Text style={reviewStyles.warning} testID={`add-music-hold-${batch.hold}`}>
          {t(HOLD_TEXT[batch.hold])}
        </Text>
      ) : null}
      {failures(batch).map(([reason, count]) => (
        <Text key={reason} style={reviewStyles.warning} testID={`add-music-failed-${reason}`}>
          {many(`jobs.reason.${reason}`, count)}
        </Text>
      ))}
      <View style={reviewStyles.wrap}>
        {batch.hold === "wifi" ? <PillButton testID="add-music-mobile-data" label={t("parrot.addMusic.useMobileData")} onPress={() => void account.allowMobileData(batch.id)} /> : null}
        {batch.hold === "quota" || batch.hold === "paused" ? <PillButton testID="add-music-resume" label={t("shell.jobs.song.retry")} onPress={account.resume} /> : null}
        {batch.ended && batch.setAside.length > 0 ? <PillButton testID="add-music-retry" label={t("shell.jobs.song.retry")} onPress={() => void account.retry(batch.id)} /> : null}
        {batch.ended ? (
          <PillButton testID="add-music-remove" label={t("shell.jobs.remove")} onPress={() => void account.remove(batch.id)} />
        ) : (
          <PillButton testID="add-music-stop" label={t("shell.jobs.cancel")} onPress={stop} />
        )}
      </View>
    </View>
  );
};

/** The line over Home and Library while music is being added: it opens the add-music page. Nothing the rest of the time. */
export const AddMusicStatusRow = () => {
  const { t, many } = useAddMusicWords();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const flow = useAddMusicFlow();
  const { batches } = useAddMusicUploads();
  const line = useBatchLine();
  const batch = batches.find((one) => !one.ended) ?? batches.find((one) => one.setAside.length > 0);
  const text =
    flow.step === "review"
      ? t("shell.import.review.ready")
      : flow.step === "reading"
        ? flow.total > 0
          ? many("import.scanningCount", flow.total, { done: flow.done, total: flow.total })
          : t("shell.import.scanning")
        : batch
          ? batch.hold
            ? t(HOLD_TEXT[batch.hold])
            : line(batch)
          : null;
  if (text === null) return null;
  return (
    <Pressable testID="add-music-status" accessibilityRole="button" onPress={() => navigation.navigate("AddMusic")} style={styles.status}>
      <View style={reviewStyles.row}>
        <Text style={[reviewStyles.name, styles.statusText]} numberOfLines={2}>
          {text}
        </Text>
        <ChevronRight size={18} color={colors.textMuted} />
      </View>
      {flow.step === "idle" && batch && !batch.ended ? <Bar batch={batch} /> : null}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  track: { height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: 4, backgroundColor: colors.accent },
  status: {
    minHeight: 48,
    justifyContent: "center",
    gap: spacing.xs,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  statusText: { flex: 1 },
});
