import React, { memo, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { castPeople } from "@space/shared/libraryCast";
import type { MediaCastMember } from "@space/shared/libraryTypes";
import { theme } from "../theme/theme";
import { initials } from "../tv/lib/detailsMedia";
import { MediaArtwork } from "./MediaArtwork";

/** People shown in the phone's cast rail. */
const MAX_PEOPLE = 16;

/** The cards of the title page's cast rail: one per person, all their roles under the name (LIB-CAST-03). */
export const DetailsCastCards = memo(({ cast }: { cast: readonly MediaCastMember[] }) => {
  const people = useMemo(() => castPeople(cast).slice(0, MAX_PEOPLE), [cast]);
  return people.map((person) => (
    <View key={person.id} style={styles.card} testID={`details-person-${person.id}`}>
      <View style={styles.avatarWrap}>
        {/* Initials while there is no photo, or for good when the library has none (UX-PHONE-04). */}
        <MediaArtwork path={person.profilePath} owner={person.id} kind="profile" style={styles.avatar} fallback={<Text style={styles.initials}>{initials(person.name)}</Text>} />
      </View>
      <View style={styles.words}>
        <Text style={styles.name} numberOfLines={1}>
          {person.name}
        </Text>
        {person.roles.map((role) => (
          <Text key={role} style={styles.role} numberOfLines={1}>
            {role}
          </Text>
        ))}
      </View>
    </View>
  ));
});
DetailsCastCards.displayName = "DetailsCastCards";

const styles = StyleSheet.create({
  card: { width: 72, gap: 6, alignItems: "center" },
  avatarWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    overflow: "hidden",
    backgroundColor: theme.colors.surfaceRaised,
    alignItems: "center",
    justifyContent: "center",
  },
  avatar: { width: "100%", height: "100%" },
  initials: { color: theme.colors.text, fontSize: 18, fontWeight: "700" },
  words: { alignSelf: "stretch", gap: 1 },
  name: { color: theme.colors.text, fontSize: 11.5, fontWeight: "600", textAlign: "center" },
  role: { color: theme.colors.textMuted, fontSize: 11, textAlign: "center" },
});
