// "Wrong album? Search" (PAR-UP-05) on the phone: another album of this import, or one from our music library.
import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { MobileBottomSheet, MobileSheetScrollView, useMobileSheetClose } from "@space/mobile-shell/bottom-sheet";
import { useScreenDialog } from "@space/mobile-shell/screen-watchdog";
import { MobileButton } from "@space/mobile-shell/components";
import { dotted, PillButton } from "@space/mobile-upload/import-card";
import { parrotAlbumKey } from "@space/parrot-core";
import { useParrotAlbumSearch, type ParrotImportCard, type ParrotImportFoundAlbum, type ParrotImportReview } from "@space/parrot-ingest/review";
import { colors, spacing } from "../../theme";
import { ReviewCover, ReviewField, reviewStyles, useAddMusicWords } from "./parts";

export type AlbumSearchCalls = Parameters<typeof useParrotAlbumSearch>[0];

/** The albums of this import the card's songs may belong to; none: nothing is drawn. */
export const HereAlbums = ({ review, card, onChosen }: { review: ParrotImportReview; card: ParrotImportCard; onChosen?: () => void }) => {
  const { t, many } = useAddMusicWords();
  const here = review.hereFor(card);
  if (here.length === 0) return null;
  return (
    <View style={styles.list} testID="import-match-here">
      <Text style={reviewStyles.muted}>{t("shell.import.match.here")}</Text>
      {here.map(({ key, found, cover, have, total }) => (
        <View key={key} style={reviewStyles.row} testID="import-match-here-result">
          <ReviewCover src={cover.src} seed={key} size={48} />
          <View style={reviewStyles.grow}>
            <Text style={reviewStyles.name}>{found.album.title}</Text>
            <Text style={reviewStyles.muted}>{many("import.match.incomplete", total, { have, total })}</Text>
          </View>
          <PillButton
            label={t("shell.import.match.moveHere")}
            onPress={() => {
              review.chooseAlbum(card, { album: found.album, cover: found.cover });
              onChosen?.();
            }}
          />
        </View>
      ))}
    </View>
  );
};

const Search = ({ review, card, calls }: { review: ParrotImportReview; card: ParrotImportCard; calls: AlbumSearchCalls }) => {
  const { t } = useAddMusicWords();
  const close = useMobileSheetClose();
  const search = useParrotAlbumSearch(calls, { artist: review.cardArtist(card), album: review.cardTitle(card) });
  const choose = (found: ParrotImportFoundAlbum) => {
    review.chooseAlbum(card, { album: found.album, cover: found.cover });
    close();
  };
  const results = search.answer?.kind === "found" ? search.answer.results : [];
  const run = () => void search.search();
  return (
    <MobileSheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheet}>
      <HereAlbums review={review} card={card} onChosen={() => close()} />
      <ReviewField caption testID="import-match-search-artist" label={t("shell.import.review.artist")} value={search.artist} onChangeText={search.setArtist} onSubmit={run} />
      <ReviewField caption testID="import-match-search-album" label={t("shell.import.review.album")} value={search.album} onChangeText={search.setAlbum} onSubmit={run} />
      <MobileButton
        testID="import-match-search-go"
        label={t("shell.import.match.searchGo")}
        disabled={search.searching || (!search.artist.trim() && !search.album.trim())}
        onPress={run}
      />
      {search.searching ? (
        <View style={reviewStyles.wrap}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={reviewStyles.muted}>{t("shell.manage.searching")}</Text>
        </View>
      ) : search.answer?.kind === "failed" ? (
        <Text style={reviewStyles.warning} testID="import-match-search-failed">
          {t("shell.import.match.searchFailed")}
        </Text>
      ) : search.answer && results.length === 0 ? (
        <Text style={reviewStyles.muted} testID="import-match-search-none">
          {t("shell.import.match.searchNone")}
        </Text>
      ) : null}
      {results.map((found) => (
        <View key={parrotAlbumKey(found.album)} style={reviewStyles.row} testID="import-match-result">
          <ReviewCover src={found.cover} seed={parrotAlbumKey(found.album)} size={48} />
          <View style={reviewStyles.grow}>
            <Text style={reviewStyles.name}>{found.album.title}</Text>
            <Text style={reviewStyles.muted}>{dotted(found.album.artist.name, found.album.year)}</Text>
          </View>
          <PillButton label={t("shell.import.match.select")} onPress={() => choose(found)} />
        </View>
      ))}
    </MobileSheetScrollView>
  );
};

export const AlbumSearchSheet = ({ visible, onClose, ...search }: { visible: boolean; onClose: () => void } & React.ComponentProps<typeof Search>) => {
  const { t } = useAddMusicWords();
  useScreenDialog(visible);
  return (
    <MobileBottomSheet visible={visible} onClose={onClose} title={t("shell.import.match.search")} testID="import-match-search" fullHeight>
      <Search {...search} />
    </MobileBottomSheet>
  );
};

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  sheet: { gap: spacing.md, padding: spacing.lg },
});
