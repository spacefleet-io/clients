import React, { forwardRef, useMemo, useState } from "react";
import { TextInput, type TextInputInstance } from "react-native";
import { tvFocusRings } from "./TvFocusable";
import { useTvAccent } from "./tokens";
import { useTvStyles } from "./tvScale";

/** A text field for the TV: the app's accent ring sits outside it while the remote is on it (UX-TV-35). */
export const TvTextField = forwardRef<TextInputInstance, React.ComponentProps<typeof TextInput>>(({ style, onFocus, onBlur, ...rest }, ref) => {
  const accent = useTvAccent().color;
  const rings = useTvStyles(useMemo(() => tvFocusRings(accent), [accent]));
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      {...rest}
      ref={ref}
      focusable
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[style, focused && rings.outside]}
    />
  );
});
TvTextField.displayName = "TvTextField";
