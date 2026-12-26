import React from "react";
import { Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import { ChevronDown, ChevronUp } from "lucide-react-native";
import type { StorageByTitleView } from "@space/shared/useStorageByTitle";
import { useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { useTvOnlyScale, useTvOnlyStyles } from "../tv/tvScale";

/** What the remote can stop on: a TV hands its `TvFocusable`, a phone needs none. */
export type StorageFocusable = React.ComponentType<
  Omit<PressableProps, "style" | "children"> & {
    style?: StyleProp<ViewStyle>;
    ring?: "outside" | "inside" | "none";
    scale?: number;
    children?: React.ReactNode;
  }
>;

const RIPPLE = { color: "rgba(219, 223, 240, 0.16)", foreground: true } as const;

const Button = ({
  Focusable,
  style,
  label,
  expanded,
  ringed = false,
  onPress,
  children,
}: {
  Focusable: StorageFocusable | undefined;
  style: StyleProp<ViewStyle>;
  label: string;
  expanded?: boolean;
  /** Its text starts at its own edge: on a TV it needs room for the ring. */
  ringed?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) => {
  const styles = useTvOnlyStyles(baseStyles);
  const shared = {
    style,
    onPress,
    accessibilityRole: "button",
    accessibilityLabel: label,
    ...(expanded === undefined ? {} : { accessibilityState: { expanded } }),
  } as const;
  return Focusable ? (
    <Focusable {...shared} style={[style, ringed && styles.ringed]} ring="inside" scale={1}>
      {children}
    </Focusable>
  ) : (
    <Pressable {...shared} android_ripple={RIPPLE}>
      {children}
    </Pressable>
  );
};

/** One line of the list. A TV scrolls by moving the focus, so there every line can hold it. */
const Row = ({ Focusable, children }: { Focusable: StorageFocusable | undefined; children: React.ReactNode }) => {
  const styles = useTvOnlyStyles(baseStyles);
  return Focusable ? (
    <Focusable style={[styles.row, styles.ringed]} ring="inside" scale={1} accessibilityRole="text">
      {children}
    </Focusable>
  ) : (
    <View style={styles.row}>{children}</View>
  );
};

/** The row of the app that can name its titles: it opens and closes the list (STOR-USE-01). */
export const MobileStorageByTitleToggle = ({
  label,
  value,
  open,
  onToggle,
  Focusable,
}: {
  label: string;
  value: string;
  open: boolean;
  onToggle: () => void;
  Focusable?: StorageFocusable;
}) => {
  const { t } = useTranslation();
  const { colors } = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  const scale = useTvOnlyScale();
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <Button
      Focusable={Focusable}
      style={styles.toggle}
      label={`${t("subscription.storage.titles", { app: label })}, ${value}`}
      expanded={open}
      ringed
      onPress={onToggle}
    >
      <Text style={[styles.toggleLabel, { color: colors.textMuted }]}>{label}</Text>
      <Text style={[styles.value, { color: colors.text }]}>{value}</Text>
      <Chevron size={16 * scale} color={colors.textMuted} />
    </Button>
  );
};

/** What each title takes, biggest first, then everything that belongs to no single title: the lines add up to the app's figure. */
export const MobileStorageByTitleList = ({
  view,
  size,
  Focusable,
}: {
  view: StorageByTitleView;
  size: (bytes: number) => string;
  Focusable?: StorageFocusable;
}) => {
  const { t } = useTranslation();
  const { colors } = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  if (view.phase === "closed") return null;
  const button = [styles.button, { backgroundColor: colors.surfaceRaised }];
  return (
    <View style={[styles.list, { borderColor: colors.border }]} testID="account-storage-by-title">
      {view.phase === "loading" ? (
        <Text style={[styles.hint, { color: colors.textDim }]}>{t("subscription.storage.titlesLoading")}</Text>
      ) : null}
      {view.phase === "failed" ? (
        <>
          <Text style={[styles.hint, { color: colors.text }]}>{t("subscription.storage.titlesFailed")}</Text>
          <Button Focusable={Focusable} style={button} label={t("subscription.retry")} onPress={view.retry}>
            <Text style={[styles.buttonText, { color: colors.text }]}>{t("subscription.retry")}</Text>
          </Button>
        </>
      ) : null}
      {view.titles.map((title) => (
        <Row key={title.id} Focusable={Focusable}>
          <View style={styles.name}>
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
              {title.title}
            </Text>
            {title.detail ? (
              <Text style={[styles.hint, { color: colors.textDim }]} numberOfLines={1}>
                {title.detail}
              </Text>
            ) : null}
          </View>
          <Text style={[styles.value, { color: colors.text }]}>{size(title.usedBytes)}</Text>
        </Row>
      ))}
      {view.hasMore ? (
        <Button Focusable={Focusable} style={button} label={t("subscription.storage.titlesMore")} onPress={view.showMore}>
          <Text style={[styles.buttonText, { color: colors.text }]}>{t("subscription.storage.titlesMore")}</Text>
        </Button>
      ) : null}
      {view.otherBytes > 0 ? (
        <Row Focusable={Focusable}>
          <View style={styles.name}>
            <Text style={[styles.title, { color: colors.text }]}>{t("subscription.storage.everythingElse")}</Text>
            <Text style={[styles.hint, { color: colors.textDim }]}>{t("subscription.storage.everythingElseHint")}</Text>
          </View>
          <Text style={[styles.value, { color: colors.text }]}>{size(view.otherBytes)}</Text>
        </Row>
      ) : null}
    </View>
  );
};

const baseStyles = StyleSheet.create({
  toggle: { flexDirection: "row", alignItems: "center", minHeight: 48, gap: 8, borderRadius: 12, overflow: "hidden" },
  toggleLabel: { fontSize: 13, flex: 1 },
  value: { fontSize: 14, fontWeight: "700", textAlign: "right" },
  list: { gap: 6, paddingLeft: 12, borderLeftWidth: 1 },
  row: { flexDirection: "row", alignItems: "center", minHeight: 32, gap: 12, paddingVertical: 2 },
  // The ring is drawn inside the line: it widens past its text, which stays aligned with the lines around it.
  ringed: { paddingHorizontal: 10, marginHorizontal: -10, borderRadius: 12 },
  name: { flex: 1 },
  title: { fontSize: 13 },
  hint: { fontSize: 12, lineHeight: 16 },
  button: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  buttonText: { fontSize: 14, fontWeight: "700" },
});
