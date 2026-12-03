/**
 * The phone's show/hide eye of a password field (UX-PHONE-14): a 48 dp icon button (UX-PHONE-13) that names what it
 * does to the screen reader. Every phone password field draws it: `MobileAuthInput` in its row, `MobileInput` and the
 * erase dialog over the right end of their box (`MOBILE_PASSWORD_REVEAL_OVERLAY`). The TV has none (UX-TV-16).
 */
import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Eye, EyeOff } from "lucide-react-native";
import { useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { MOBILE_ICON_BUTTON_SIZE, MobileIconButton } from "./mobile-icon-button";

type MobilePasswordRevealButtonProps = {
  revealed: boolean;
  onToggle: () => void;
  /** The field's testID; the button is `<testID>-toggle`. */
  fieldTestID?: string;
  style?: StyleProp<ViewStyle>;
};

export const MobilePasswordRevealButton = ({ revealed, onToggle, fieldTestID, style }: MobilePasswordRevealButtonProps) => {
  const theme = useMobileShellTheme();
  const { t } = useTranslation();
  const Icon = revealed ? EyeOff : Eye;
  return (
    <MobileIconButton
      testID={fieldTestID ? `${fieldTestID}-toggle` : undefined}
      label={t(revealed ? "login.hidePassword" : "login.showPassword")}
      onPress={onToggle}
      style={style}
    >
      <Icon size={18} color={theme.colors.textDim} />
    </MobileIconButton>
  );
};

/** Draws the eye over the right end of a bordered input; the input keeps `MOBILE_PASSWORD_REVEAL_INSET` free for it. */
export const MobilePasswordRevealOverlay = (props: MobilePasswordRevealButtonProps) => (
  <View style={styles.overlay} pointerEvents="box-none">
    <MobilePasswordRevealButton {...props} />
  </View>
);

/** The input's right padding under the overlaid eye. */
export const MOBILE_PASSWORD_REVEAL_INSET = MOBILE_ICON_BUTTON_SIZE + 4;

const styles = StyleSheet.create({
  overlay: { position: "absolute", right: 2, top: 0, bottom: 0, justifyContent: "center" },
});
