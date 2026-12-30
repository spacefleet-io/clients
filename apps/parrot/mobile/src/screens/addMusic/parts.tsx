// The small pieces the pages of adding music share (PAR-UP-17).
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { Check } from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import { shellPluralForm } from "@space/parrot-core/shell-strings";
import { formatLocalizedStorage } from "@space/shared/format";
import { colors, spacing } from "../../theme";
import { FadeInCover } from "@space/mobile-shell/phone-app/cover-picture";
import { ParrotArt } from "../art";

/** The computer's own words for the review (`shell.*`), with their counted forms and sizes. */
export const useAddMusicWords = () => {
  const { t, i18n } = useTranslation();
  const plural = (n: number) => shellPluralForm(i18n.language, n);
  return {
    t,
    /** A `shell.` text counted on `n`; `on` picks its plural by another number ("2 of 10 songs"). */
    many: (key: string, n: number, values: Record<string, string | number> = {}, on = n) => t(`shell.${key}.${plural(on)}`, { n, ...values }),
    size: (bytes: number) => formatLocalizedStorage(bytes, i18n.language),
  };
};

/** A tick box, 24 dp drawn and 48 dp to touch. */
export const TickBox = ({ on, label, onToggle, disabled, testID }: { on: boolean; label: string; onToggle: () => void; disabled?: boolean; testID?: string }) => (
  <Pressable
    testID={testID}
    accessibilityRole="checkbox"
    accessibilityLabel={label}
    accessibilityState={{ checked: on, disabled: disabled ?? false }}
    disabled={disabled}
    hitSlop={12}
    onPress={onToggle}
    style={[styles.box, on && styles.boxOn, disabled && styles.off]}
  >
    {on ? <Check size={16} color={colors.accentText} /> : null}
  </Pressable>
);

/** A small button inside a row or a card. */
export const PillButton = ({ label, onPress, disabled, icon, testID }: { label: string; onPress: () => void; disabled?: boolean; icon?: React.ReactNode; testID?: string }) => (
  <Pressable
    testID={testID}
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ disabled: disabled ?? false }}
    disabled={disabled}
    hitSlop={8}
    onPress={onPress}
    style={({ pressed }) => [styles.pill, pressed && { backgroundColor: colors.surfaceRaised }, disabled && styles.off]}
  >
    {icon}
    <Text style={styles.pillText}>{label}</Text>
  </Pressable>
);

const TONES = { accent: colors.accent, warning: colors.warning, muted: colors.textMuted };

export const Badge = ({ label, tone, testID }: { label: string; tone: keyof typeof TONES; testID?: string }) => (
  <Text testID={testID} style={[styles.badge, { color: TONES[tone], borderColor: TONES[tone] }]}>
    {label}
  </Text>
);

/** A cover or photo of the review (a data: URL), over the drawn one: a picture the phone cannot draw leaves that one. */
export const ReviewCover = ({ src, seed, size, radius = 8 }: { src: string | null; seed: string; size: number; radius?: number }) => {
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <View style={{ width: size, height: size, borderRadius: radius, overflow: "hidden" }}>
      <ParrotArt seed={seed} size={size} radius={radius} coverKey={null} />
      {src && src !== broken ? <FadeInCover uri={src} fade={false} onError={() => setBroken(src)} /> : null}
    </View>
  );
};

/** A name the user can change in place; `caption` is drawn above it, `label` is what a screen reader says. */
export const ReviewField = ({
  label,
  caption,
  value,
  onChangeText,
  onBlur,
  disabled,
  numeric,
  onSubmit,
  style,
  testID,
}: {
  label: string;
  caption?: boolean;
  value: string;
  onChangeText: (value: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  numeric?: boolean;
  onSubmit?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) => (
  <View style={style}>
    {caption ? <Text style={styles.caption}>{label}</Text> : null}
    <TextInput
      testID={testID}
      accessibilityLabel={label}
      style={[styles.input, disabled && styles.locked]}
      value={value}
      editable={!disabled}
      autoCorrect={false}
      keyboardType={numeric ? "number-pad" : "default"}
      returnKeyType={onSubmit ? "search" : "done"}
      onSubmitEditing={onSubmit}
      onChangeText={onChangeText}
      onBlur={onBlur}
    />
  </View>
);

/** "Artist · 2003", without the parts that are missing. */
export const dotted = (...parts: (string | number | null | undefined)[]) => parts.filter((part) => part !== null && part !== undefined && part !== "").join(" · ");

export const reviewStyles = StyleSheet.create({
  card: { gap: spacing.sm, padding: spacing.md, borderRadius: 14, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  wrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  grow: { flex: 1, gap: 2 },
  heading: { color: colors.text, fontSize: 17, fontWeight: "700" },
  name: { color: colors.text, fontSize: 15, fontWeight: "600" },
  muted: { color: colors.textMuted, fontSize: 13 },
  warning: { color: colors.warning, fontSize: 13 },
  danger: { color: colors.danger, fontSize: 13 },
});

const styles = StyleSheet.create({
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  off: { opacity: 0.45 },
  caption: { color: colors.textMuted, fontSize: 13, marginBottom: spacing.xs },
  input: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surfaceRaised,
    color: colors.text,
    fontSize: 15,
  },
  /** Still read while the album is looked up, so the name stays legible; only the box goes. */
  locked: { backgroundColor: "transparent", color: colors.textMuted },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    minHeight: 34,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pillText: { color: colors.text, fontSize: 13, fontWeight: "600", flexShrink: 1 },
  badge: { fontSize: 12, fontWeight: "600", borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
});
