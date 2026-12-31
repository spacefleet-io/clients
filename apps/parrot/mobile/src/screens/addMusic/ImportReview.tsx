// The review of the picked songs (PAR-UP-17): what was found, album by album, checked and changed before anything is
// sent. Its state and rules are the computer's (`useParrotImportReview`); an album opens over the list.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { usePreventRemove } from "@react-navigation/native";
import { MobileButton } from "@space/mobile-shell/components";
import { requestNotificationPermission } from "@space/mobile-shell/notification-permission";
import { dotted, PillButton } from "@space/mobile-upload/import-card";
import { useParrotImportReview, type ParrotImportCard, type ParrotImportReview } from "@space/parrot-ingest/review";
import { evaluateImportQuota } from "@space/shared/importQuota";
import type { AddMusicReview } from "../../lib/addMusicReview";
import { listSongs } from "../../lib/library";
import { useSession } from "../../state/session";
import { useQuery } from "../../state/useQuery";
import { colors, spacing } from "../../theme";
import { PageBackButton, usePageBottom, usePageTop } from "../pageBack";
import { AlbumDetail } from "./AlbumDetail";
import { LyricsFiles, LyricsSongSheet } from "./LyricsFiles";
import { Badge, ReviewCover, reviewStyles, TickBox, useAddMusicWords } from "./parts";
import { QuotaQuestion } from "./QuotaGate";

const NO_SONGS: Awaited<ReturnType<typeof listSongs>> = [];

const AlbumRow = ({ review, card, onOpen }: { review: ParrotImportReview; card: ParrotImportCard; onOpen: () => void }) => {
  const { t, many } = useAddMusicWords();
  const files = card.files.map((entry) => entry.file);
  const ticked = files.every(review.isTicked);
  const title = review.cardTitle(card);
  const total = card.kind === "library" && card.found.tracklistKnown ? card.found.album.tracks.length : 0;
  const have = review.onTracksOf(card);
  return (
    <View style={[reviewStyles.card, reviewStyles.row]} testID="import-review-album">
      <TickBox testID="import-review-album-check" on={ticked} label={title} onToggle={() => review.setTicked(files, !ticked)} />
      <View style={reviewStyles.grow}>
        <Pressable testID="import-review-album-open" accessibilityRole="button" onPress={onOpen} style={reviewStyles.row}>
          <ReviewCover src={review.coverOf(card).src} seed={card.key} size={56} />
          <View style={reviewStyles.grow}>
            <Text style={reviewStyles.name} numberOfLines={2}>
              {title}
            </Text>
            <Text style={reviewStyles.muted} numberOfLines={1}>
              {dotted(review.cardArtist(card), review.cardYear(card))}
            </Text>
          </View>
        </Pressable>
        <View style={[reviewStyles.wrap, styles.badges]}>
          {card.state === "searching" ? (
            <>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={reviewStyles.muted} testID="import-album-looking">
                {t("shell.import.lookup.looking")}
              </Text>
              <PillButton testID="import-album-as-is" label={t("shell.import.lookup.asIs")} onPress={() => review.stopLookup(card)} />
            </>
          ) : (
            <Badge tone={card.kind === "library" ? "accent" : "warning"} label={t(`shell.import.source.${card.kind}`)} />
          )}
          {review.isCheck(card) ? <Badge testID="import-album-check" tone="warning" label={t("shell.import.match.check")} /> : null}
          {have < total ? <Badge testID="import-album-incomplete" tone="muted" label={many("import.match.incomplete", total, { have, total })} /> : null}
        </View>
      </View>
    </View>
  );
};

/** What will be sent, what still has to be looked at, and the way on. */
const Footer = ({ review, total, onWalk, onCancel }: { review: ParrotImportReview; total: number; onWalk: () => void; onCancel: () => void }) => {
  const { t, many, size } = useAddMusicWords();
  const bottom = usePageBottom();
  const { looking, pending, importing, keptLyrics, goesIn } = review;
  return (
    <View style={[styles.footer, { paddingBottom: spacing.lg + bottom }]}>
      {total > 0 ? (
        <Text style={reviewStyles.name} testID="import-review-summary">
          {many("import.review.summary", total, { selected: importing.length, total, size: size(review.importingBytes) })}
        </Text>
      ) : null}
      {keptLyrics.length > 0 ? <Text style={reviewStyles.muted}>{many("import.lyrics.count", keptLyrics.length)}</Text> : null}
      {looking > 0 ? (
        <Text style={reviewStyles.muted} testID="import-review-still-looking">
          {many("import.review.stillLooking", looking)}
        </Text>
      ) : null}
      {pending.length > 0 ? (
        <Text style={reviewStyles.warning} testID="import-review-to-check">
          {many("import.review.toCheck", pending.length)}
        </Text>
      ) : null}
      {goesIn.length > 0 ? (
        <Text style={reviewStyles.muted} numberOfLines={2} testID="import-review-goes-in">
          {many("import.review.goesIn", goesIn.length, { albums: goesIn.join(", ") })}
        </Text>
      ) : null}
      {review.quotaCheckFailed ? (
        <Text style={reviewStyles.danger} testID="import-quota-check-failed">
          {t("shell.import.quota.checkFailed")}
        </Text>
      ) : null}
      {review.confirmFailed ? (
        <Text style={reviewStyles.danger} testID="import-confirm-failed">
          {t("shell.import.review.confirmFailed")}
        </Text>
      ) : null}
      <View style={styles.buttons}>
        <View style={styles.button}>
          <MobileButton testID="import-review-cancel" variant="secondary" label={t("shell.import.review.cancel")} disabled={review.busy} onPress={onCancel} />
        </View>
        <View style={styles.button}>
          {pending.length > 0 ? (
            <MobileButton testID="import-review-walk" label={many("import.review.walk", pending.length)} onPress={onWalk} />
          ) : (
            <MobileButton
              testID="import-review-confirm"
              label={importing.length === 0 && keptLyrics.length > 0 ? many("import.lyrics.confirm", keptLyrics.length) : many("import.review.confirm", importing.length)}
              disabled={!review.canConfirm}
              loading={review.busy}
              onPress={() => void review.confirm()}
            />
          )}
        </View>
      </View>
    </View>
  );
};

export const ImportReview = ({ review: opened, leftOut, onDone }: { review: AddMusicReview; leftOut: ReadonlySet<string>; onDone: () => void }) => {
  const { t, many } = useAddMusicWords();
  const { scan, calls, addPicture, searchImportAlbums } = opened;
  const { library } = useSession();
  const top = usePageTop();
  // The library's songs, for lyrics files that go on one of them.
  const songs = useQuery(() => listSongs(), [library.version]);
  const review = useParrotImportReview({
    scan,
    tracks: songs.data ?? NO_SONGS,
    calls,
    leftOut,
    onDone,
    // Android shows the import's progress only with the user's leave; it goes on without it.
    onStarted: () => void requestNotificationPermission(),
  });
  const searchCalls = useMemo(() => ({ importCover: calls.importCover, searchImportAlbums }), [calls, searchImportAlbums]);
  const [open, setOpen] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null);
  const { current, quotaAsk } = review;
  const detail = open && scan.entries.length > 0;

  const verdict = quotaAsk ? evaluateImportQuota(quotaAsk).verdict : null;
  useEffect(() => {
    // Nearly full still fits: the phone has no plan to offer (ACCT-PAY-02), so there is nothing to ask.
    if (verdict === "high-usage") review.answerQuota("all");
  }, [verdict]);

  const leave = () =>
    Alert.alert(t("parrot.addMusic.leaveTitle"), t("parrot.addMusic.leaveBody"), [
      { text: t("parrot.addMusic.leaveStay"), style: "cancel" },
      { text: t("parrot.addMusic.leaveStop"), style: "destructive", onPress: () => void review.cancel() },
    ]);
  const back = () => {
    if (review.busy) return;
    if (quotaAsk) return review.answerQuota(null);
    if (detail) return setOpen(false);
    leave();
  };
  // Back never drops a review by surprise: it closes the open album first, then asks.
  usePreventRemove(true, back);

  const openCard = (card: ParrotImportCard) => {
    review.select(card);
    setOpen(true);
  };
  const looksRight = useCallback(() => {
    // The next album to check opens by itself; after the last one the list is back.
    if (review.pending.length <= 1) setOpen(false);
    if (current) review.confirmMatch(current);
  }, [review, current]);

  if (quotaAsk && verdict === "does-not-fit") {
    return (
      <>
        <QuotaQuestion figures={quotaAsk} items={quotaAsk.items} onAnswer={review.answerQuota} />
        <PageBackButton onPress={back} />
      </>
    );
  }
  const all = review.importing.length === scan.entries.length;
  return (
    <View style={styles.page} testID="import-review">
      {detail ? (
        <AlbumDetail review={review} card={current} calls={searchCalls} addPicture={addPicture} onLooksRight={looksRight} onPlace={setPlacing} />
      ) : (
        <FlatList
          testID="import-review-list"
          data={review.cards}
          keyExtractor={(card) => card.key}
          contentContainerStyle={[styles.list, { paddingTop: top }]}
          ListHeaderComponent={
            <View style={styles.header}>
              <Text style={styles.title} accessibilityRole="header">
                {t("shell.addMusic.title")}
              </Text>
              <Text style={reviewStyles.muted}>{t("shell.import.review.ready")}</Text>
              {scan.entries.length > 0 ? (
                <View style={reviewStyles.row}>
                  <TickBox testID="import-review-all" on={all} label={t("shell.import.review.all")} onToggle={() => review.setTicked(scan.entries.map((entry) => entry.file), !all)} />
                  <Text style={reviewStyles.name}>{t("shell.import.review.all")}</Text>
                </View>
              ) : scan.lyrics.length === 0 ? (
                <Text style={reviewStyles.muted} testID="import-review-empty">
                  {t("shell.import.review.empty")}
                </Text>
              ) : null}
            </View>
          }
          renderItem={({ item }) => <AlbumRow review={review} card={item} onOpen={() => openCard(item)} />}
          ListFooterComponent={
            <>
              {scan.unreadable.length > 0 ? (
                <Text style={reviewStyles.warning} testID="import-review-unreadable">
                  {many("import.review.unreadable", scan.unreadable.length)}
                </Text>
              ) : null}
              <LyricsFiles lyrics={review.lyrics} all={scan.entries.length === 0} onPlace={setPlacing} />
            </>
          }
        />
      )}
      <Footer
        review={review}
        total={scan.entries.length}
        onWalk={() => {
          // From the list the first check opens; from an album, the next one.
          if (detail) review.walkChecks();
          else if (review.pending[0]) openCard(review.pending[0]);
        }}
        onCancel={leave}
      />
      <PageBackButton onPress={back} />
      <LyricsSongSheet lyrics={review.lyrics} file={placing} onClose={() => setPlacing(null)} />
    </View>
  );
};

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.sm },
  header: { gap: spacing.sm, paddingBottom: spacing.xs },
  title: { color: colors.text, fontSize: 24, fontWeight: "700" },
  badges: { paddingTop: spacing.xs },
  footer: { gap: spacing.xs, padding: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.bg },
  buttons: { flexDirection: "row", gap: spacing.md, paddingTop: spacing.xs },
  button: { flex: 1 },
});
