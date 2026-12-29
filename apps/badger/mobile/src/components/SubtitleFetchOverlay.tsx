import React from "react";
import { ActivityIndicator, StyleSheet, TVFocusGuideView, View } from "react-native";
import { useTvOnlyStyles } from "@space/mobile-shell/tv/tvScale";
import type { SubtitleFetchFlowInput } from "@space/shared/subtitleFetchFlow";
import { theme } from "../theme/theme";
import { IS_TV } from "../tv/lib/tvRuntime";
import { SubtitleFetchPanel, type SubtitleFetchPanelProps } from "./SubtitleFetchPanel";

/**
 * "Get subtitles" as a card over the dimmed screen: the paused video in the player, the title page on the TV. A spinner
 * until the title is read (`input` null). On the TV the remote's focus stays inside the card: without the trap, Down
 * from a language goes to the player's Play button hidden behind it (PLAY-SUBGET-27).
 */
export const SubtitleFetchOverlay = ({
  testID,
  input,
  ...panel
}: Omit<SubtitleFetchPanelProps, "input"> & { testID: string; input: SubtitleFetchFlowInput | null }) => {
  const styles = useTvOnlyStyles(baseStyles);
  const card = (
    <View style={styles.card}>
      {input ? <SubtitleFetchPanel input={input} {...panel} /> : <ActivityIndicator color={theme.colors.text} />}
    </View>
  );
  return IS_TV ? (
    <TVFocusGuideView testID={testID} style={styles.backdrop} autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight>
      {card}
    </TVFocusGuideView>
  ) : (
    <View testID={testID} style={styles.backdrop}>
      {card}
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
