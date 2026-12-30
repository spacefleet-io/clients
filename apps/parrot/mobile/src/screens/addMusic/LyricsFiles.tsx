// The lyrics files of an import (PAR-LYR-09) on the phone: where each goes, and the sheet that puts one on another song.
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { FileText } from "lucide-react-native";
import { MobileBottomSheet, MobileSheetScrollView, useMobileSheetClose } from "@space/mobile-shell/bottom-sheet";
import { useScreenDialog } from "@space/mobile-shell/screen-watchdog";
import { dotted, PillButton } from "@space/mobile-upload/import-card";
import { parrotComparableName } from "@space/parrot-core";
import { parrotLyricsSongKey, type ParrotImportLyrics, type ParrotImportLyricsState } from "@space/parrot-ingest/review";
import { colors, spacing } from "../../theme";
import { Badge, ReviewField, reviewStyles, useAddMusicWords } from "./parts";

const RESULTS = 8;

/** The line under a song that has a lyrics file. */
export const SongLyricsLine = ({ lyrics, songFile, onPlace }: { lyrics: ParrotImportLyrics; songFile: string; onPlace: (file: string) => void }) => {
  const { t } = useAddMusicWords();
  const state = lyrics.onSong.get(parrotLyricsSongKey({ file: songFile }));
  if (!state) return null;
  return (
    <View style={reviewStyles.wrap} testID="import-song-lyrics">
      <Text style={[reviewStyles.muted, styles.shrink]}>{t("shell.import.lyrics.line", { file: state.item.name })}</Text>
      <PillButton testID="import-song-lyrics-change" label={t("shell.import.lyrics.change")} onPress={() => onPlace(state.item.file)} />
      <PillButton testID="import-song-lyrics-remove" label={t("shell.import.lyrics.remove")} onPress={() => lyrics.pick(state.item.file, null)} />
    </View>
  );
};

const LyricsRow = ({ lyrics, state, onPlace }: { lyrics: ParrotImportLyrics; state: ParrotImportLyricsState; onPlace: (file: string) => void }) => {
  const { t } = useAddMusicWords();
  const { item } = state;
  const guess =
    !state.song && item.guess && !item.problem
      ? lyrics.optionOf.get(parrotLyricsSongKey(item.guess.source === "import" ? { file: item.guess.id } : { trackId: item.guess.id }))
      : undefined;
  const shown = state.song ? lyrics.optionOf.get(parrotLyricsSongKey(state.song)) : guess;
  const sureness = state.how ?? (guess ? "unsure" : "none");
  return (
    <View style={reviewStyles.card} testID="import-lyrics-file">
      <View style={reviewStyles.row}>
        <FileText size={18} color={colors.textMuted} />
        <Text style={[reviewStyles.name, styles.fill]}>{item.name}</Text>
        {item.problem ? null : <Badge testID="import-lyrics-confidence" tone={state.song ? "accent" : "warning"} label={t(`shell.import.lyrics.${sureness}`)} />}
      </View>
      {item.problem ? (
        <Text style={reviewStyles.warning} testID="import-lyrics-problem">
          {item.problem === "unreadable"
            ? t("shell.import.lyrics.unreadable")
            : t(`shell.lyricsProblem.${item.problem.kind}`, "line" in item.problem ? { line: item.problem.line } : {})}
        </Text>
      ) : (
        <>
          <Text style={reviewStyles.muted} testID="import-lyrics-song">
            {shown ? dotted(shown.artist, shown.album, shown.title) : t("shell.import.lyrics.choose")}
          </Text>
          <View style={reviewStyles.wrap}>
            {guess ? <PillButton testID="import-lyrics-use" label={t("shell.import.lyrics.use")} onPress={() => lyrics.pick(item.file, guess.song)} /> : null}
            <PillButton testID="import-lyrics-change" label={t("shell.import.lyrics.change")} onPress={() => onPlace(item.file)} />
          </View>
        </>
      )}
    </View>
  );
};

/** Every lyrics file when nothing else was picked (`all`), else the ones on no song yet. */
export const LyricsFiles = ({ lyrics, all, onPlace }: { lyrics: ParrotImportLyrics; all: boolean; onPlace: (file: string) => void }) => {
  const { t } = useAddMusicWords();
  const shown = all ? lyrics.states : lyrics.states.filter((state) => !state.song);
  if (shown.length === 0) return null;
  return (
    <View style={styles.list} testID={all ? "import-lyrics-files" : "import-lyrics-to-place"}>
      <Text style={reviewStyles.heading}>{t(all ? "shell.import.lyrics.files" : "shell.import.lyrics.toPlace")}</Text>
      {shown.map((state) => (
        <LyricsRow key={state.item.file} lyrics={lyrics} state={state} onPlace={onPlace} />
      ))}
    </View>
  );
};

const SongSearch = ({ lyrics, file }: { lyrics: ParrotImportLyrics; file: string }) => {
  const { t } = useAddMusicWords();
  const close = useMobileSheetClose();
  const [query, setQuery] = useState("");
  const words = parrotComparableName(query).split(" ").filter(Boolean);
  const found = words.length === 0 ? [] : lyrics.options.filter((option) => words.every((word) => option.search.includes(word))).slice(0, RESULTS);
  return (
    <MobileSheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheet}>
      <ReviewField caption testID="import-lyrics-search-input" label={t("shell.import.lyrics.search")} value={query} onChangeText={setQuery} />
      {words.length > 0 && found.length === 0 ? <Text style={reviewStyles.muted}>{t("shell.import.lyrics.noResult")}</Text> : null}
      {found.map((option) => (
        <Pressable
          key={option.key}
          testID="import-lyrics-result"
          accessibilityRole="button"
          style={({ pressed }) => [styles.result, pressed && { backgroundColor: colors.surfaceRaised }]}
          onPress={() => {
            lyrics.pick(file, option.song);
            close();
          }}
        >
          <View style={reviewStyles.grow}>
            <Text style={reviewStyles.name}>{option.title}</Text>
            <Text style={reviewStyles.muted}>{dotted(option.artist, option.album)}</Text>
          </View>
          {option.here ? <Badge tone="muted" label={t("shell.import.lyrics.here")} /> : null}
        </Pressable>
      ))}
    </MobileSheetScrollView>
  );
};

/** Puts the lyrics file `file` on a song of the import or of the library; null: closed. */
export const LyricsSongSheet = ({ lyrics, file, onClose }: { lyrics: ParrotImportLyrics; file: string | null; onClose: () => void }) => {
  const { t } = useAddMusicWords();
  useScreenDialog(file !== null);
  return (
    <MobileBottomSheet visible={file !== null} onClose={onClose} title={t("shell.import.lyrics.choose")} testID="import-lyrics-search" fullHeight>
      {file === null ? null : <SongSearch lyrics={lyrics} file={file} />}
    </MobileBottomSheet>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  list: { gap: spacing.sm, paddingTop: spacing.md },
  sheet: { gap: spacing.sm, padding: spacing.lg },
  result: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.sm, borderRadius: 10 },
});
