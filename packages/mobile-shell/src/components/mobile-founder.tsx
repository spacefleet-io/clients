import React from "react";
import { StyleSheet, Text, View, type ViewStyle } from "react-native";
import { founderCopy } from "@space/shared/founder";
import { founderBadgeText, founderNoticeText, useFounderStatus } from "../founder";
import { useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { useTvOnlyStyles } from "../tv/tvScale";
import { MobileNoticeToast } from "./mobile-notice-toast";

type MobileFounderNoticeProps = {
  language: string;
  /** Tapping the card: the shell opens Settings, where the badge is. */
  onOpen: () => void;
  onClose: () => void;
};

/**
 * The one-time "🎫 Founder ticket recognised. Your 30% for life is applied to your plan." notice (WAIT-FOUND-04) on the
 * phone, drawn as the shell's floating notice (UX-NOTICE-01). The shell's queue owns the timer and marks it seen.
 */
export const MobileFounderNotice = ({ language, onOpen, onClose }: MobileFounderNoticeProps) => {
  const text = founderNoticeText(language);
  return (
    <MobileNoticeToast
      testID="founder-notice"
      title={text.title}
      hint={text.body}
      accessibilityLabel={`${text.title} ${text.body}`}
      closeLabel={text.dismiss}
      onOpen={onOpen}
      onClose={onClose}
    />
  );
};

/**
 * "Founder 🎫 · since the waitlist, {date}" on the account in Settings, in the app's language, only for a founder
 * (WAIT-FOUND-04). `showPriceLabel` adds "Founder price, −30% for life" where the plan is shown (the phone and TV never
 * show prices, ACCT-PAY-02).
 */
export const MobileFounderBadge = ({ showPriceLabel = false, style }: { showPriceLabel?: boolean; style?: ViewStyle }) => {
  const { i18n } = useTranslation();
  const language = i18n.language;
  const theme = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  const status = useFounderStatus();
  if (!status?.founder) return null;
  return (
    <View testID="settings-founder-badge" style={[styles.badge, style]}>
      <Text style={[styles.label, { color: theme.colors.accent }]}>{founderBadgeText(language, status.since)}</Text>
      {showPriceLabel ? (
        <Text testID="settings-founder-price" style={[styles.price, { color: theme.colors.textMuted }]}>
          {founderCopy(language).priceLabel}
        </Text>
      ) : null}
    </View>
  );
};

const baseStyles = StyleSheet.create({
  badge: { gap: 2 },
  label: { fontSize: 13, fontWeight: "700" },
  price: { fontSize: 12 },
});
