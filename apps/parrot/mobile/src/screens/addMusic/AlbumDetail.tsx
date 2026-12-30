// One album of the import (PAR-UP-05) on the phone: its cover and names, the album found for it, and its songs, all
// changed in place. The rules are the shared review's; this only draws them.
import React, { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from "react-native";
import { ChevronDown, ChevronUp } from "lucide-react-native";
import { MobileButton, MobileIconButton } from "@space/mobile-shell/components";
import { dotted, PillButton } from "@space/mobile-upload/import-card";
import { parrotAlbumArtists } from "@space/parrot-core";
import { parrotFileName, type ParrotImportCard, type ParrotImportReview, type ParrotLibraryCard } from "@space/parrot-ingest/review";
import { COVER_MAX_BYTES } from "@space/shared/coverPicture";
import { formatClock } from "@space/shared/format";
import type { AddMusicReview } from "../../lib/addMusicReview";
import { useEditSuggest } from "../../state/editLookups";
import { pickPicture, SuggestList, useManage } from "../../state/manage";
import { useSession } from "../../state/session";
import { colors, spacing } from "../../theme";
import { PhotoCredit } from "../artist/pieces";
import { usePageTop } from "../pageBack";
import { AlbumSearchSheet, HereAlbums, type AlbumSearchCalls } from "./AlbumSearch";
import { CoverSheet } from "./CoverSheet";
import { SongLyricsLine } from "./LyricsFiles";
import { Badge, ReviewCover, ReviewField, reviewStyles, TickBox, useAddMusicWords } from "./parts";

type Entry = ParrotImportCard["files"][number];
/** A line of the album: a song of the import, or a track of the found album that is not in it (`entry` null). */
type Line = { key: string; entry: Entry | null; number: string; title: string; index: number };

const linesOf = (review: ParrotImportReview, card: ParrotImportCard): Line[] => {
  const line = (entry: Entry, number: string, index: number): Line => ({ key: entry.file, entry, number, title: review.songTitle(card, entry), index });
  if (card.kind === "file") return card.files.map((entry, index) => line(entry, String(review.slotOf(entry.file)?.number || "–"), index));
  const { tracks, added } = review.trackRows(card);
  return [
    ...tracks.map(({ track, entry }, index) =>
      entry ? line(entry, String(track.number), index) : { key: `track:${track.disc}:${track.number}`, entry: null, number: String(track.number), title: track.title, index },
    ),
    ...added.map((entry, index) => line(entry, "+", tracks.length + index)),
  ];
};

/** PAR-UP-10: the other album this song is on, and moving it there or back. */
const AlsoOn = ({ review, file }: { review: ParrotImportReview; file: string }) => {
  const { t, many } = useAddMusicWords();
  const also = review.alsoOnOf(file);
  if (!also) return null;
  const { album } = also;
  const there =
    also.state === "kept" && also.total > 0
      ? many("import.match.moveThereCount", also.n, { album, total: also.total }, also.total)
      : t("shell.import.match.moveThere", { album });
  return (
    <View style={styles.also} testID="import-also-on">
      <Text style={reviewStyles.warning}>{t(also.state === "moved" ? "shell.import.match.movedFrom" : "shell.import.match.alsoOn", { album })}</Text>
      <PillButton
        testID="import-also-on-move"
        label={also.state === "moved" ? t("shell.import.match.moveBack") : there}
        disabled={also.taken}
        onPress={() => review.moveAlsoOn(file, also.state === "moved" ? "home" : "there")}
      />
      {also.taken ? <Text style={reviewStyles.muted}>{t("shell.import.match.moveThereTaken")}</Text> : null}
    </View>
  );
};

const SongLine = ({ review, card, line, count, onPlace }: { review: ParrotImportReview; card: ParrotImportCard; line: Line; count: number; onPlace: (file: string) => void }) => {
  const { t } = useAddMusicWords();
  const { entry, number, title, index } = line;
  if (!entry) {
    return (
      <View style={[styles.song, styles.missing]} testID="import-match-track-missing">
        <View style={reviewStyles.row}>
          <Text style={styles.number}>{number}</Text>
          <View style={reviewStyles.grow}>
            <Text style={reviewStyles.name}>{title}</Text>
            <Text style={reviewStyles.muted}>{t("shell.import.match.notImported")}</Text>
          </View>
        </View>
      </View>
    );
  }
  const { file } = entry;
  const readOnly = card.state === "searching";
  // Our music library's album keeps its own order; only the songs of a file album are put in order by hand.
  const movable = card.kind === "file" && !readOnly && count > 1;
  return (
    <View style={styles.song} testID="import-review-song">
      <View style={reviewStyles.row}>
        <TickBox testID="import-review-song-check" on={review.isTicked(file)} label={title} onToggle={() => review.setTicked([file], !review.isTicked(file))} />
        <Text style={styles.number}>{number}</Text>
        <ReviewField
          testID="import-review-song-title"
          style={styles.fill}
          label={t("shell.import.review.songName", { n: index + 1 })}
          value={title}
          disabled={readOnly}
          onChangeText={(value) => review.typeSong(file, value)}
        />
        {movable ? (
          <View>
            <MobileIconButton testID="import-song-up" label={t("parrot.addMusic.moveUp", { title })} disabled={index === 0} style={styles.move} onPress={() => review.moveSong(card, file, index - 1)}>
              <ChevronUp size={20} color={index === 0 ? colors.border : colors.textMuted} />
            </MobileIconButton>
            <MobileIconButton
              testID="import-song-down"
              label={t("parrot.addMusic.moveDown", { title })}
              disabled={index === count - 1}
              style={styles.move}
              onPress={() => review.moveSong(card, file, index + 2)}
            >
              <ChevronDown size={20} color={index === count - 1 ? colors.border : colors.textMuted} />
            </MobileIconButton>
          </View>
        ) : null}
      </View>
      <Text style={[reviewStyles.muted, styles.under]} numberOfLines={1} ellipsizeMode="middle">
        {dotted(entry.durationMs === null ? null : formatClock(entry.durationMs / 1000), parrotFileName(file))}
      </Text>
      {card.kind === "library" ? <AlsoOn review={review} file={file} /> : null}
      <SongLyricsLine lyrics={review.lyrics} songFile={file} onPlace={onPlace} />
    </View>
  );
};

/** The album our music library found: its artists, and whether the user still has to say it is the right one. */
const FoundAlbum = ({ review, card, onLooksRight }: { review: ParrotImportReview; card: ParrotLibraryCard; onLooksRight: () => void }) => {
  const { t } = useAddMusicWords();
  const { album } = card.found;
  const photoOf = (id: string | null) => (id ? review.photos[id] : undefined);
  const credits = parrotAlbumArtists(album).flatMap((artist) => photoOf(artist.id)?.credit ?? []);
  return (
    <View style={reviewStyles.card} testID="import-match-album">
      {parrotAlbumArtists(album).map((artist) => (
        <View key={artist.id ?? artist.name} style={reviewStyles.row}>
          <ReviewCover src={photoOf(artist.id)?.photo ?? null} seed={artist.id ?? artist.name} size={40} radius={20} />
          <Text style={[reviewStyles.name, styles.fill]}>{artist.name}</Text>
        </View>
      ))}
      {credits.map((credit, index) => (
        <PhotoCredit key={index} credit={credit} />
      ))}
      {review.isCheck(card) ? (
        <>
          <Text style={reviewStyles.warning} testID="import-match-check">
            {t("shell.import.match.checkHint")}
          </Text>
          <MobileButton testID="import-match-confirm" label={t("shell.import.match.looksRight")} onPress={onLooksRight} />
        </>
      ) : null}
      <View style={reviewStyles.wrap}>
        <PillButton testID="import-match-clear" label={t("shell.import.match.clear")} onPress={() => review.clearMatch(card)} />
      </View>
    </View>
  );
};

/** Where the lookup of a file album stands, and what was taken off its files' names. */
const FileAlbum = ({ review, card }: { review: ParrotImportReview; card: Exclude<ParrotImportCard, ParrotLibraryCard> }) => {
  const { t, many } = useAddMusicWords();
  const { state } = card;
  const cleanups = review.cleanupsOf(card);
  return (
    <>
      {state === "asis" ? null : (
        <View style={reviewStyles.card} testID="import-lookup-strip">
          <View style={reviewStyles.row}>
            {state === "searching" ? <ActivityIndicator color={colors.accent} /> : null}
            <View style={reviewStyles.grow}>
              <Text style={reviewStyles.name}>{t({ searching: "shell.import.lookup.searchingTitle", failed: "shell.import.lookup.failed", notfound: "shell.import.lookup.notFound" }[state])}</Text>
              <Text style={reviewStyles.muted}>{t({ searching: "shell.import.lookup.searchingHint", failed: "shell.import.lookup.failedHint", notfound: "shell.import.lookup.notFoundHint" }[state])}</Text>
            </View>
          </View>
          {state === "searching" ? (
            <View style={reviewStyles.wrap}>
              <PillButton testID="import-lookup-as-is" label={t("shell.import.lookup.asIs")} onPress={() => review.stopLookup(card)} />
            </View>
          ) : null}
        </View>
      )}
      {cleanups.length > 0 && state !== "searching" ? (
        <View style={reviewStyles.card} testID="import-cleanup">
          <Text style={reviewStyles.name}>{t("shell.import.cleanup.title")}</Text>
          {cleanups.map(({ rule, text, count, undone }) => (
            <View key={rule} style={reviewStyles.row}>
              <Text style={[reviewStyles.muted, styles.fill, undone && styles.undone]}>
                {rule === "full-album" ? t("shell.import.cleanup.album", { text }) : many(rule === "artist-prefix" ? "import.cleanup.start" : "import.cleanup.end", count, { text })}
              </Text>
              <PillButton testID="import-cleanup-undo" label={t(undone ? "shell.import.cleanup.redo" : "shell.import.cleanup.undo")} onPress={() => review.toggleCleanup(card, rule)} />
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
};

export const AlbumDetail = ({
  review,
  card,
  calls,
  addPicture,
  onLooksRight,
  onPlace,
}: {
  review: ParrotImportReview;
  card: ParrotImportCard;
  calls: AlbumSearchCalls;
  addPicture: AddMusicReview["addPicture"];
  onLooksRight: () => void;
  onPlace: (file: string) => void;
}) => {
  const { t, many, size } = useAddMusicWords();
  const { notify } = useManage();
  const { library } = useSession();
  const top = usePageTop();
  const [sheet, setSheet] = useState<"cover" | "search" | null>(null);
  const suggest = useEditSuggest({ key: card.key, original: null, libraryVersion: library.version });
  const lines = linesOf(review, card);
  const readOnly = card.state === "searching";
  const title = review.cardTitle(card);
  const bytes = useMemo(() => card.files.reduce((sum, entry) => sum + entry.size, 0), [card.files]);

  const chooseImage = async () => {
    try {
      const picked = await pickPicture(t("shell.manage.coverTooLarge", { max: String(COVER_MAX_BYTES / 2 ** 20) }));
      if (!picked) return;
      if ("tooLarge" in picked) return notify(picked.tooLarge, "error");
      const picture = picked.kind === "file" ? await addPicture(picked) : null;
      if (!picture) return notify(t("shell.addMusic.scanFailed"), "error");
      review.addPicture(card, picture);
    } catch (error) {
      console.warn(`[add-music] cover picker failed: ${error instanceof Error ? error.message : String(error)}`);
      notify(t("shell.addMusic.scanFailed"), "error");
    }
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.cover}>
        <ReviewCover src={review.coverOf(card).src} seed={card.key} size={168} radius={14} />
        {readOnly ? null : <PillButton testID="import-cover-change" label={t("shell.import.cover.change")} onPress={() => setSheet("cover")} />}
      </View>
      <View style={reviewStyles.wrap}>
        <Badge tone={card.kind === "library" ? "accent" : "warning"} label={t(`shell.import.source.${card.kind}`)} />
        <Text style={reviewStyles.muted}>{size(bytes)}</Text>
      </View>
      <ReviewField caption testID="import-field-album" label={t("shell.import.review.album")} value={title} disabled={readOnly} onChangeText={(value) => review.typeAlbum(card, "album", value)} />
      <ReviewField
        caption
        testID="import-field-artist"
        label={t("shell.import.review.artist")}
        value={review.cardArtist(card)}
        disabled={readOnly}
        onChangeText={(value) => {
          review.typeAlbum(card, "artist", value);
          suggest.ask(value.trim() ? { kind: "album", field: "artist", text: value, fields: { title, artist: value } } : null);
        }}
      />
      {suggest.list ? (
        <SuggestList
          list={suggest.list}
          kind="album"
          onPick={(suggestion, name) => {
            review.pickArtist(card, name, suggestion.kind === "artist" ? null : (suggestion.album?.title ?? null));
            suggest.ask(null);
          }}
        />
      ) : null}
      <ReviewField
        caption
        numeric
        testID="import-field-year"
        style={styles.year}
        label={t("shell.import.review.year")}
        value={review.cardYear(card)}
        disabled={readOnly}
        onChangeText={(value) => review.typeAlbum(card, "year", value)}
      />
      {card.kind === "library" ? <FoundAlbum review={review} card={card} onLooksRight={onLooksRight} /> : <FileAlbum review={review} card={card} />}
      {review.isCheck(card) ? <HereAlbums review={review} card={card} /> : null}
      {readOnly ? null : (
        <View style={reviewStyles.wrap}>
          <PillButton testID="import-match-search-open" label={t("shell.import.match.search")} onPress={() => setSheet("search")} />
        </View>
      )}
      <Text style={reviewStyles.heading}>
        {card.kind === "library" ? many("import.match.tracks", card.found.album.tracks.length) : t("shell.import.review.songsCount", { n: card.files.length })}
      </Text>
    </View>
  );

  return (
    <>
      <FlatList
        key={card.key}
        testID="import-album-detail"
        data={lines}
        keyExtractor={(line) => line.key}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, { paddingTop: top }]}
        ListHeaderComponent={header}
        renderItem={({ item }) => <SongLine review={review} card={card} line={item} count={lines.length} onPlace={onPlace} />}
      />
      <CoverSheet visible={sheet === "cover"} onClose={() => setSheet(null)} review={review} card={card} onChooseImage={() => void chooseImage()} />
      <AlbumSearchSheet visible={sheet === "search"} onClose={() => setSheet(null)} review={review} card={card} calls={calls} />
    </>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  header: { gap: spacing.md, paddingBottom: spacing.sm },
  cover: { alignItems: "center", gap: spacing.sm },
  year: { width: 120 },
  song: { gap: spacing.xs, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  missing: { opacity: 0.55 },
  number: { width: 24, textAlign: "center", color: colors.textMuted, fontSize: 14, fontVariant: ["tabular-nums"] },
  move: { height: 32 },
  under: { paddingLeft: 24 + 24 + spacing.md * 2 },
  also: { gap: spacing.xs, alignItems: "flex-start" },
  undone: { textDecorationLine: "line-through" },
});
