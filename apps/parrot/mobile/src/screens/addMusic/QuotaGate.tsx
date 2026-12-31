// Whether the picked songs fit the account (PAR-QUOTA-01), on the phone: it says what is missing and lets the user keep
// fewer albums. It never speaks of a plan: a phone app sends nobody to a payment (ACCT-PAY-02).
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from "react-native";
import { MobileButton } from "@space/mobile-shell/components";
import { evaluateImportQuota } from "@space/shared/importQuota";
import {
  useParrotImportQuotaGate,
  type ParrotImportQuotaFigures,
  type ParrotImportQuotaItem,
  type ParrotImportReviewCalls,
  type ParrotImportScan,
} from "@space/parrot-ingest/review";
import { colors, spacing } from "../../theme";
import { usePageBottom, usePageTop } from "../pageBack";
import { reviewStyles, TickBox, useAddMusicWords } from "./parts";

/** The first albums that fit together in `room` bytes. */
const fitting = (items: readonly ParrotImportQuotaItem[], room: number) => {
  const ids = new Set<string>();
  let left = room;
  for (const item of items) {
    if (item.bytes > left) continue;
    ids.add(item.id);
    left -= item.bytes;
  }
  return ids;
};

/** The songs do not fit: `onAnswer` gets the albums kept, or null when the import is given up. */
export const QuotaQuestion = ({
  figures,
  items,
  onAnswer,
}: {
  figures: ParrotImportQuotaFigures;
  items: readonly ParrotImportQuotaItem[];
  onAnswer: (ids: ReadonlySet<string> | null) => void;
}) => {
  const { t, size } = useAddMusicWords();
  const top = usePageTop();
  const bottom = usePageBottom();
  const { neededBytes, spaceLeftBytes } = evaluateImportQuota({ ...figures, items: [...items] });
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => fitting(items, spaceLeftBytes));
  const pickedBytes = items.reduce((sum, item) => sum + (picked.has(item.id) ? item.bytes : 0), 0);
  const choice = items.length > 1;
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  return (
    <View style={styles.page} testID="import-quota-question">
      <FlatList
        data={choice ? items : []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingTop: top }]}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              {t("parrot.addMusic.tooBigTitle")}
            </Text>
            <Text style={styles.body}>{t("parrot.addMusic.tooBigBody", { needed: size(neededBytes), left: size(spaceLeftBytes) })}</Text>
            <Text style={styles.body}>{t(choice ? "parrot.addMusic.tooBigChoose" : "parrot.addMusic.tooBigFewer")}</Text>
          </View>
        }
        renderItem={({ item }) => (
          <View style={[reviewStyles.card, reviewStyles.row]}>
            <TickBox testID="import-quota-item" on={picked.has(item.id)} label={item.label} onToggle={() => toggle(item.id)} />
            <Text style={[reviewStyles.name, { flex: 1 }]}>{item.label}</Text>
            <Text style={reviewStyles.muted}>{size(item.bytes)}</Text>
          </View>
        )}
      />
      <View style={[styles.footer, { paddingBottom: spacing.lg + bottom }]}>
        {choice ? (
          <Text style={pickedBytes > spaceLeftBytes ? reviewStyles.danger : reviewStyles.muted} testID="import-quota-picked">
            {size(pickedBytes)} / {size(spaceLeftBytes)}
          </Text>
        ) : null}
        <View style={styles.buttons}>
          <View style={styles.button}>
            <MobileButton testID="import-quota-cancel" variant="secondary" label={t("shell.import.review.cancel")} onPress={() => onAnswer(null)} />
          </View>
          {choice ? (
            <View style={styles.button}>
              <MobileButton
                testID="import-quota-continue"
                label={t("parrot.addMusic.tooBigContinue")}
                disabled={picked.size === 0 || pickedBytes > spaceLeftBytes}
                onPress={() => onAnswer(picked)}
              />
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
};

/** Opens the review (`children`) with the files left out of it, after asking when the songs do not fit. */
export const QuotaGate = ({
  scan,
  calls,
  onCancel,
  backButton,
  children,
}: {
  scan: ParrotImportScan;
  calls: ParrotImportReviewCalls;
  onCancel: () => void;
  /** The page's back button, over everything but the review, which has its own. */
  backButton: React.ReactNode;
  children: (leftOut: ReadonlySet<string>) => React.ReactNode;
}) => {
  const { room, question, answer } = useParrotImportQuotaGate(scan, calls.importQuotaFigures);
  // Nearly full still fits: nothing to choose, and no plan to offer here.
  const asks = question?.verdict === "does-not-fit";
  useEffect(() => {
    if (question && !asks) answer(question.items.map((item) => item.id));
  }, [question]);

  if (room) return children(room.leftOut);
  return (
    <>
      {question && asks ? (
        <QuotaQuestion figures={question} items={question.items} onAnswer={(ids) => (ids ? answer([...ids]) : onCancel())} />
      ) : (
        <View style={styles.waiting}>
          <ActivityIndicator color={colors.accent} />
        </View>
      )}
      {backButton}
    </>
  );
};

const styles = StyleSheet.create({
  page: { flex: 1 },
  waiting: { flex: 1, alignItems: "center", justifyContent: "center" },
  list: { padding: spacing.lg, gap: spacing.sm },
  header: { gap: spacing.sm, paddingBottom: spacing.sm },
  title: { color: colors.text, fontSize: 24, fontWeight: "700" },
  body: { color: colors.textMuted, fontSize: 15 },
  footer: { gap: spacing.sm, padding: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  buttons: { flexDirection: "row", gap: spacing.md },
  button: { flex: 1 },
});
