import React, { memo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { TvViewInstance } from "@space/mobile-shell/tv/tvViewInstance";
import { MediaArtwork } from "../../../components/MediaArtwork";
import { initials } from "../../lib/detailsMedia";
import { useTvStyles } from "@space/mobile-shell/tv/tvScale";
import { TV_COLOR, TV_FONT } from "../../ui";
import { TvFocusable } from "@space/mobile-shell/tv/TvFocusable";

/** One person of the Cast & crew tab, with all their roles (LIB-CAST-03). */
export type TvDetailsPerson = { id: string; name: string; roles: readonly string[]; profilePath: string | null };

type Props = {
  cast: readonly TvDetailsPerson[];
  /** Receives the first person, the target of DOWN from the tabs. */
  firstRef: (view: TvViewInstance | null) => void;
};

/**
 * Cast & crew tab (UX-TV-06, mockup `.cast`): one row of cards, each a rounded tile with the person's photo or initials,
 * then the name and one line per role. The row scrolls sideways as the focus moves along it. The screen passes the director and
 * writers first, their job as role (LIB-CREW-01), then the cast with the character as role.
 */
export const TvDetailsCast = memo(({ cast, firstRef }: Props) => {
  const styles = useTvStyles(baseStyles);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.scroller}
      contentContainerStyle={styles.row}
      testID="tv-details-cast"
    >
      {cast.map((member, index) => (
        <Person key={member.id} member={member} viewRef={index === 0 ? firstRef : undefined} />
      ))}
    </ScrollView>
  );
});
TvDetailsCast.displayName = "TvDetailsCast";

const Person = memo(({ member, viewRef }: { member: TvDetailsPerson; viewRef?: (view: TvViewInstance | null) => void }) => {
  const styles = useTvStyles(baseStyles);
  return (
    <TvFocusable
      ref={viewRef}
      style={styles.person}
      accessibilityLabel={[member.name, ...member.roles].join(", ")}
      testID={`tv-details-person-${member.id}`}
    >
      <View style={styles.tile}>
        {/* Initials while there is no photo, or for good when the library has none. */}
        <MediaArtwork path={member.profilePath} owner={member.id} kind="profile" style={styles.faceImage} fallback={<Text style={styles.initials}>{initials(member.name)}</Text>} />
      </View>
      <Text style={styles.name} numberOfLines={2}>
        {member.name}
      </Text>
      {member.roles.map((role) => (
        <Text key={role} style={styles.role} numberOfLines={1}>
          {role}
        </Text>
      ))}
    </TvFocusable>
  );
});
Person.displayName = "TvDetailsPerson";

/** Sizes in design dp: the mockup's px halved (scaled with the TV, UX-TV-13). */
const baseStyles = StyleSheet.create({
  // The scroller clips what sticks out of it: the padding holds the focus ring, the margins keep the cards in place.
  scroller: { marginHorizontal: -10, marginVertical: -4 },
  // Each card keeps its own height: stretched to the person with the most roles, the focus ring would frame empty space.
  row: { gap: 13, paddingVertical: 10, paddingHorizontal: 10, alignItems: "flex-start" },
  person: { width: 85, borderRadius: 6 },
  tile: {
    height: 60,
    borderRadius: 6,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: TV_COLOR.secondary,
    borderWidth: 0.5,
    borderColor: TV_COLOR.borderSoft,
  },
  faceImage: { width: "100%", height: "100%" },
  initials: { fontFamily: TV_FONT.display, fontSize: 20, fontWeight: "600", color: "rgba(222, 226, 242, 0.8)" },
  name: { marginTop: 5, fontFamily: TV_FONT.body, fontSize: 9.5, fontWeight: "700", color: TV_COLOR.text },
  role: { fontFamily: TV_FONT.body, fontSize: 8, color: TV_COLOR.muted },
});
