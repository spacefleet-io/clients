// How the shared plan panel (`MobileAccountPlanPanel`, ACCT-PAY-02 / STOR-USE-01) looks in a TV's Settings > Account
// (UX-SET-04): each of its groups is a muted heading over a read-only block, like the Language group's. Badger's and
// Parrot's TVs pass it as the panel's `Group`.
import React from "react";
import { StyleSheet, View } from "react-native";
import { TvEyebrow } from "./TvText";
import { TV_COLOR, TV_RADII } from "./tokens";
import { useTvStyles } from "./tvScale";

export const TvPlanGroup = ({ title, children }: { title: string; children: React.ReactNode }) => {
  const styles = useTvStyles(baseStyles);
  return (
    <>
      <TvEyebrow tone="muted" style={styles.heading} accessibilityRole="header">
        {title}
      </TvEyebrow>
      <View style={styles.block}>{children}</View>
    </>
  );
};

const baseStyles = StyleSheet.create({
  heading: { marginTop: 9 },
  block: { padding: 14, borderRadius: TV_RADII.card, backgroundColor: TV_COLOR.listOnSky, borderWidth: 0.75, borderColor: "rgba(68, 71, 90, 0.55)" },
});
