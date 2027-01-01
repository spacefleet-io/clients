// What a phone shows of an import being sent (INGS-PHONE-01): how far it is, what holds it back, and what the user can do
// about it. Every library app draws the same card and the same line over its library; each brings its own words.
import React from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useMobileShellTheme } from "@space/mobile-shell/theme";
import type { UploadBatchSnapshot, UploadHold } from "./queue";

export type ImportWords = {
  added: (count: number) => string;
  alreadyThere: (count: number) => string;
  failed: (count: number) => string;
  uploading: (progress: { done: number; total: number; sentBytes: number; bytes: number }) => string;
  publishing: string;
  holds: Record<UploadHold, string>;
  /** What kind of failure an error is; files that failed for the same reason share one line. */
  reasonOf: (error: string) => string;
  /** That reason in words, never the raw error (UX-JOBS-03). */
  reason: (reason: string, count: number) => string;
  /** The file to name under the reason: the one the error names, for an item sent from several files, or the item's own. */
  fileOf?: (error: string, item: { file: { name: string } }) => string;
  useMobileData: string;
  retry: string;
  remove: string;
  stop: string;
  stopTitle: string;
  stopBody: string;
  stopKeep: string;
  stopConfirm: string;
};

export type ImportActions = {
  allowMobileData: (batchId: string) => Promise<void>;
  /** Sends the files of an import that failed again. */
  retry: (batchId: string) => Promise<void>;
  /** Stops an import, or takes an ended one off the list. */
  remove: (batchId: string) => Promise<void>;
  /** Whatever held the uploads back may be over: the library opened, the connection came back, room was made. */
  resume: () => void;
};

type Batch = UploadBatchSnapshot<unknown, unknown>;

/** "Artist · 2003", without the parts that are missing. */
export const dotted = (...parts: (string | number | null | undefined)[]) => parts.filter((part) => part !== null && part !== undefined && part !== "").join(" · ");

const importLine = (batch: Batch, words: ImportWords): string => {
  if (batch.ended) {
    const added = batch.done - batch.alreadyThere;
    return dotted(
      added > 0 ? words.added(added) : null,
      batch.alreadyThere > 0 ? words.alreadyThere(batch.alreadyThere) : null,
      batch.setAside.length > 0 ? words.failed(batch.setAside.length) : null
    );
  }
  return batch.sentBytes >= batch.bytes ? words.publishing : words.uploading(batch);
};

/** A small button inside a row or a card. */
export const PillButton = ({ label, onPress, disabled, icon, testID }: { label: string; onPress: () => void; disabled?: boolean; icon?: React.ReactNode; testID?: string }) => {
  const { colors } = useMobileShellTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled ?? false }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.pill, { borderColor: colors.border }, pressed && { backgroundColor: colors.surfaceRaised }, disabled && styles.off]}
    >
      {icon}
      <Text style={[styles.pillText, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
};

const Bar = ({ batch }: { batch: Batch }) => {
  const { colors } = useMobileShellTheme();
  return (
    <View style={[styles.track, { backgroundColor: colors.border }]}>
      <View style={[styles.fill, { backgroundColor: colors.accent, width: `${batch.bytes > 0 ? Math.min(100, (batch.sentBytes / batch.bytes) * 100) : 0}%` }]} />
    </View>
  );
};

/** One import on the page for adding files. `testID` starts the names of all it draws. */
export const ImportCard = ({ batch, words, actions, testID }: { batch: Batch; words: ImportWords; actions: ImportActions; testID: string }) => {
  const { colors } = useMobileShellTheme();
  const failures = new Map<string, { count: number; files: string[] }>();
  for (const item of batch.setAside) {
    const error = item.error ?? "";
    const reason = words.reasonOf(error);
    const file = words.fileOf?.(error, item);
    const { count, files } = failures.get(reason) ?? { count: 0, files: [] };
    failures.set(reason, { count: count + 1, files: file ? [...files, file] : files });
  }
  const askToStop = () =>
    Alert.alert(words.stopTitle, words.stopBody, [
      { text: words.stopKeep, style: "cancel" },
      { text: words.stopConfirm, style: "destructive", onPress: () => void actions.remove(batch.id) },
    ]);
  const warning = [styles.warning, { color: colors.warning }];
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]} testID={`${testID}-import`}>
      <Text style={[styles.line, { color: colors.text }]} testID={`${testID}-import-line`}>
        {importLine(batch, words)}
      </Text>
      {batch.ended ? null : <Bar batch={batch} />}
      {batch.hold ? (
        <Text style={warning} testID={`${testID}-hold-${batch.hold}`}>
          {words.holds[batch.hold]}
        </Text>
      ) : null}
      {[...failures].map(([reason, { count, files }]) => (
        <Text key={reason} style={warning} testID={`${testID}-failed-${reason}`}>
          {[words.reason(reason, count), ...files].join("\n")}
        </Text>
      ))}
      <View style={styles.actions}>
        {batch.hold === "wifi" ? <PillButton testID={`${testID}-mobile-data`} label={words.useMobileData} onPress={() => void actions.allowMobileData(batch.id)} /> : null}
        {batch.hold === "quota" || batch.hold === "paused" ? <PillButton testID={`${testID}-resume`} label={words.retry} onPress={actions.resume} /> : null}
        {batch.ended && batch.setAside.length > 0 ? <PillButton testID={`${testID}-retry`} label={words.retry} onPress={() => void actions.retry(batch.id)} /> : null}
        {batch.ended ? (
          <PillButton testID={`${testID}-remove`} label={words.remove} onPress={() => void actions.remove(batch.id)} />
        ) : (
          <PillButton testID={`${testID}-stop`} label={words.stop} onPress={askToStop} />
        )}
      </View>
    </View>
  );
};

/**
 * The line over the library while files are being added: it opens the page for adding them. Nothing the rest of the time.
 * `before` is what the app does with a pick before it is an import (reading it, waiting for a check).
 */
export const ImportStatusRow = ({ batches, words, before = null, icon, onPress, testID }: { batches: readonly Batch[]; words: ImportWords; before?: string | null; icon: React.ReactNode; onPress: () => void; testID: string }) => {
  const { colors } = useMobileShellTheme();
  const batch = batches.find((one) => !one.ended) ?? batches.find((one) => one.setAside.length > 0);
  if (before === null && !batch) return null;
  return (
    <Pressable testID={`${testID}-status`} accessibilityRole="button" onPress={onPress} style={[styles.status, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.statusRow}>
        <Text style={[styles.line, styles.statusText, { color: colors.text }]} numberOfLines={2}>
          {before ?? (batch!.hold ? words.holds[batch!.hold] : importLine(batch!, words))}
        </Text>
        {icon}
      </View>
      {before === null && !batch!.ended ? <Bar batch={batch!} /> : null}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  card: { gap: 8, padding: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  line: { fontSize: 15, fontWeight: "600" },
  warning: { fontSize: 13 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  track: { height: 4, borderRadius: 2, overflow: "hidden" },
  fill: { height: 4 },
  pill: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 34, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 17, borderWidth: 1 },
  pillText: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
  off: { opacity: 0.45 },
  status: {
    minHeight: 48,
    justifyContent: "center",
    gap: 4,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  statusText: { flex: 1 },
});
