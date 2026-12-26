import React, { useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { useMobileShellTheme } from "../theme";
import { useTvOnlyScale, useTvOnlyStyles } from "../tv/tvScale";
import { MOBILE_PASSWORD_REVEAL_INSET, MobilePasswordRevealOverlay } from "./mobile-password-reveal";
import { TV_FOCUS_RING_WIDTH } from "./tv-focus";

type MobileInputProps = {
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
};

export const MobileInput = ({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
  autoCapitalize = "none",
}: MobileInputProps) => {
  const theme = useMobileShellTheme();
  const scale = useTvOnlyScale();
  const styles = useTvOnlyStyles(baseStyles);
  const tv = Platform.isTV === true;
  const [focused, setFocused] = useState(false);
  // A phone password field has its eye (UX-PHONE-14); the TV's remote walk keeps none (UX-TV-16).
  const revealable = secureTextEntry === true && !tv;
  const [revealed, setRevealed] = useState(false);

  return (
    <View style={styles.wrap}>
      {label ? (
        <Text style={[styles.label, { color: theme.colors.textMuted }]}>{label}</Text>
      ) : null}
      <View>
        <TextInput
          style={[
            styles.input,
            {
              borderColor: theme.colors.controlBorder,
              color: theme.colors.text,
              backgroundColor: theme.colors.surfaceRaised,
            },
            // TV: the remote's ring in the accent colour, as on the sign-in fields (UX-TV-17).
            tv && { borderWidth: TV_FOCUS_RING_WIDTH * scale },
            tv && focused && { borderColor: theme.colors.accent },
            revealable && { paddingRight: MOBILE_PASSWORD_REVEAL_INSET },
          ]}
          onFocus={tv ? () => setFocused(true) : undefined}
          onBlur={tv ? () => setFocused(false) : undefined}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.colors.textMuted}
          secureTextEntry={secureTextEntry && !revealed}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          spellCheck={false}
        />
        {revealable ? <MobilePasswordRevealOverlay revealed={revealed} onToggle={() => setRevealed((shown) => !shown)} /> : null}
      </View>
    </View>
  );
};

const baseStyles = StyleSheet.create({
  wrap: {
    gap: 6,
  },
  label: {
    fontSize: 14,
  },
  input: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
  },
});
