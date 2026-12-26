import React from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useTvOnlyStyles } from "@space/mobile-shell/tv/tvScale";
import type { SubtitleFetchFlowInput } from "@space/shared/subtitleFetchFlow";
import { theme } from "../theme/theme";
import { SubtitleFetchPanel, type SubtitleFetchPanelProps } from "./SubtitleFetchPanel";

/**
 * "Get subtitles" as a card over the dimmed screen: the paused video in the player, the title page on the TV. A spinner
 * until the title is read (`input` null).
 */
export const SubtitleFetchOverlay = ({
  testID,
  input,
  ...panel
}: Omit<SubtitleFetchPanelProps, "input"> & { testID: string; input: SubtitleFetchFlowInput | null }) => {
  const styles = useTvOnlyStyles(baseStyles);
  return (
    <View testID={testID} style={styles.backdrop}>
      <View style={styles.card}>
        {input ? <SubtitleFetchPanel input={input} {...panel} /> : <ActivityIndicator color={theme.colors.text} />}
      </View>
    </View>
  );
};

const baseStyles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxWidth: 480,
    maxHeight: "90%",
    backgroundColor: theme.colors.surfaceRaised,
    borderRadius: 16,
    padding: 18,
  },
});
