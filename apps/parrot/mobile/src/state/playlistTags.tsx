// Playlist tags on the phone (PAR-PL-06): which view the Playlists tab shows (All playlists or By tag) and which tags
// filter it, kept here so the search card can open a tag's playlists from anywhere (UX-PHONE-12), and the two sheets
// tags need: "Pick tags" behind the Tags button (A–Z, a row picks or unpicks a tag; the phone has no chip row) and a
// playlist's "＋ Tag" picker (every tag to put on it or take off, and a field that makes a new one, reusing a tag of
// the same name). Every change is saved through the playlist editor, so a failure says so the same way.
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Check, Plus, Tag, X } from "lucide-react-native";
import crypto from "react-native-quick-crypto";
import { useTranslation } from "@space/mobile-shell/i18n";
import { MobileSheetScrollView } from "@space/mobile-shell/bottom-sheet";
import { cleanTagName, findTagByName, newTagEdit, PARROT_TAG_NAME_MAX, playlistTags, tagsAtoZ, type ParrotPlaylist, type ParrotTag } from "@space/parrot-core";
import { listTags } from "../lib/library";
import { colors, spacing } from "../theme";
import { Sheet, usePlaylistEditor } from "./playlistEditor";
import { useSession } from "./session";
import { useQuery } from "./useQuery";

export type PlaylistsMode = "all" | "byTag";

export type PlaylistTags = {
  /** Every tag, with the playlists carrying it. */
  tags: ParrotTag[];
  mode: PlaylistsMode;
  setMode: (mode: PlaylistsMode) => void;
  /** The tags filtering All playlists: a playlist shows when it carries every one. */
  picked: string[];
  /** Picks or unpicks a tag; picking it is a use (it moves up the desktop's chip line). */
  toggle: (tagId: string) => void;
  clear: () => void;
  /** A tag's playlists: All playlists with only that tag picked (a By tag tile, the search card). */
  openTag: (tagId: string) => void;
  /** The "Pick tags" sheet behind the Tags button. */
  openFilter: () => void;
  /** The "＋ Tag" picker of a playlist (`name` as shown). */
  openPicker: (playlist: Pick<ParrotPlaylist, "id" | "name">) => void;
  /** Takes a tag off a playlist; its last playlist untagged, the tag is gone. */
  untag: (playlistId: string, tagId: string) => void;
};

type TagSheet = { kind: "filter" } | { kind: "picker"; playlist: Pick<ParrotPlaylist, "id" | "name"> };

const TagsContext = createContext<PlaylistTags | null>(null);

export const usePlaylistTags = () => {
  const value = useContext(TagsContext);
  if (!value) throw new Error("usePlaylistTags outside PlaylistTagsProvider");
  return value;
};

/** Sits inside `PlaylistEditorProvider`: it saves through the editor. */
export const PlaylistTagsProvider = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation();
  const { library, localChanges } = useSession();
  const { save } = usePlaylistEditor();
  const version = library.status === "ready" ? library.version : -1;
  // A tag made or taken off shows at once, read again from the open library (PAR-PL-03).
  const loaded = useQuery(() => (library.status === "ready" ? listTags() : Promise.resolve([])), [version, localChanges]);
  const tags = useMemo(() => loaded.data ?? [], [loaded.data]);
  const [mode, setMode] = useState<PlaylistsMode>("all");
  const [pickedRaw, setPicked] = useState<string[]>([]);
  // A tag that went away (its last playlist untagged, here or on another device) is no longer picked.
  const picked = useMemo(() => (loaded.data ? pickedRaw.filter((id) => tags.some((tag) => tag.id === id)) : pickedRaw), [loaded.data, pickedRaw, tags]);
  const [sheet, setSheet] = useState<TagSheet | null>(null);

  const value = useMemo<PlaylistTags>(
    () => ({
      tags,
      mode,
      setMode,
      picked,
      toggle: (tagId) => {
        const on = !picked.includes(tagId);
        setPicked(on ? [...picked, tagId] : picked.filter((id) => id !== tagId));
        if (on) void save([{ kind: "useTag", tagIds: [tagId] }]);
      },
      clear: () => setPicked([]),
      openTag: (tagId) => {
        console.info("[parrot] open tag", tagId);
        setMode("all");
        setPicked([tagId]);
        void save([{ kind: "useTag", tagIds: [tagId] }]);
      },
      openFilter: () => setSheet({ kind: "filter" }),
      openPicker: (playlist) => setSheet({ kind: "picker", playlist }),
      untag: (playlistId, tagId) => void save([{ kind: "untag", id: playlistId, tagId }]),
    }),
    [tags, mode, picked, save]
  );
  const close = () => setSheet(null);

  return (
    <TagsContext.Provider value={value}>
      {children}
      <Sheet visible={sheet?.kind === "filter"} onClose={close} testID="tag-filter-sheet">
        <TagFilter tags={tags} picked={picked} onToggle={value.toggle} onClear={value.clear} onDone={close} />
      </Sheet>
      <Sheet visible={sheet?.kind === "picker"} onClose={close} testID="tag-picker">
        {sheet?.kind === "picker" ? (
          <TagPicker
            title={t("shell.playlists.addTagTitle", { name: sheet.playlist.name })}
            tags={tags}
            carried={playlistTags(tags, sheet.playlist.id).map((tag) => tag.id)}
            onToggle={(tag, on) => void save([on ? { kind: "tag", id: sheet.playlist.id, tagId: tag.id } : { kind: "untag", id: sheet.playlist.id, tagId: tag.id }])}
            onMake={(name) => void save([newTagEdit(sheet.playlist.id, name, tags, () => crypto.randomUUID())])}
          />
        ) : null}
      </Sheet>
    </TagsContext.Provider>
  );
};

/** One tag row of a sheet: a check when it is on. */
const TagChoice = ({ tag, on, onPress, testID }: { tag: ParrotTag; on: boolean; onPress: () => void; testID: string }) => (
  <Pressable
    testID={testID}
    accessibilityRole="checkbox"
    accessibilityLabel={tag.name}
    accessibilityState={{ checked: on }}
    onPress={onPress}
    style={({ pressed }) => [styles.choice, pressed && { opacity: 0.6 }]}
  >
    <View style={[styles.box, on && styles.boxOn]}>{on ? <Check size={16} color={colors.accentText} /> : null}</View>
    <Text style={styles.choiceText} numberOfLines={1}>
      {tag.name}
    </Text>
    <Text style={styles.detail}>{tag.playlistIds.length}</Text>
  </Pressable>
);

/** "Pick tags": every tag A–Z under its letter; Clear and Done at the bottom. */
const TagFilter = ({ tags, picked, onToggle, onClear, onDone }: { tags: ParrotTag[]; picked: string[]; onToggle: (tagId: string) => void; onClear: () => void; onDone: () => void }) => {
  const { t } = useTranslation();
  const groups = useMemo(() => tagsAtoZ(tags), [tags]);
  return (
    <>
      <Text style={styles.title}>{t("shell.playlists.pick")}</Text>
      <MobileSheetScrollView style={{ maxHeight: 420 }}>
        {groups.map((group) => (
          <View key={group.letter} testID="tag-filter-letter">
            <Text style={styles.letter}>{group.letter}</Text>
            {group.tags.map((tag) => (
              <TagChoice key={tag.id} tag={tag} on={picked.includes(tag.id)} onPress={() => onToggle(tag.id)} testID="tag-filter-choice" />
            ))}
          </View>
        ))}
      </MobileSheetScrollView>
      <View style={styles.buttons}>
        <Pressable testID="tag-filter-clear" accessibilityRole="button" disabled={picked.length === 0} accessibilityState={{ disabled: picked.length === 0 }} onPress={onClear} style={[styles.button, picked.length === 0 && { opacity: 0.4 }]}>
          <Text style={styles.cancelText}>{t("shell.playlists.clearTags")}</Text>
        </Pressable>
        <Pressable testID="tag-filter-done" accessibilityRole="button" onPress={onDone} style={[styles.button, styles.submit]}>
          <Text style={styles.submitText}>{t("shell.playlists.done")}</Text>
        </Pressable>
      </View>
    </>
  );
};

/** "＋ Tag": a field that makes a tag (or puts on the one of that name), then every tag A–Z to put on or take off. */
const TagPicker = ({
  title,
  tags,
  carried,
  onToggle,
  onMake,
}: {
  title: string;
  tags: ParrotTag[];
  carried: string[];
  onToggle: (tag: ParrotTag, on: boolean) => void;
  onMake: (name: string) => void;
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  useEffect(() => setName(""), [title]);
  const sorted = useMemo(() => tagsAtoZ(tags).flatMap((group) => group.tags), [tags]);
  const clean = cleanTagName(name);
  const existing = clean ? findTagByName(tags, clean) : undefined;
  const canMake = clean !== "" && !(existing && carried.includes(existing.id));
  const make = () => {
    if (!canMake) return;
    onMake(clean);
    setName("");
  };
  return (
    <>
      <Text style={styles.title} numberOfLines={2}>
        {title}
      </Text>
      <View style={styles.makeLine}>
        <TextInput
          testID="tag-picker-input"
          value={name}
          onChangeText={setName}
          onSubmitEditing={make}
          placeholder={t("shell.playlists.newTag")}
          placeholderTextColor={colors.textMuted}
          accessibilityLabel={t("shell.playlists.tagName")}
          maxLength={PARROT_TAG_NAME_MAX + 20}
          returnKeyType="done"
          style={styles.input}
        />
        <Pressable
          testID="tag-picker-make"
          accessibilityRole="button"
          accessibilityLabel={t("shell.playlists.makeTag")}
          accessibilityState={{ disabled: !canMake }}
          disabled={!canMake}
          onPress={make}
          style={[styles.button, styles.submit, !canMake && { opacity: 0.4 }]}
        >
          <Plus size={18} color={colors.accentText} />
          <Text style={styles.submitText}>{t("shell.playlists.makeTag")}</Text>
        </Pressable>
      </View>
      <MobileSheetScrollView style={{ maxHeight: 360 }}>
        {sorted.map((tag) => {
          const on = carried.includes(tag.id);
          return <TagChoice key={tag.id} tag={tag} on={on} onPress={() => onToggle(tag, !on)} testID="tag-picker-choice" />;
        })}
      </MobileSheetScrollView>
    </>
  );
};

/** A playlist's tags as small stamps (a row of All playlists). */
export const TagStamps = ({ names }: { names: string[] }) =>
  names.length === 0 ? null : (
    <View style={styles.stamps} testID="playlist-row-tags">
      {names.map((name) => (
        <Text key={name} style={styles.stamp} numberOfLines={1}>
          {name}
        </Text>
      ))}
    </View>
  );

/** A playlist's page: its tags as chips (each with ✕ to take it off) and "＋ Tag". */
export const PlaylistTagChips = ({ playlist }: { playlist: Pick<ParrotPlaylist, "id" | "name"> }) => {
  const { t } = useTranslation();
  const tagsState = usePlaylistTags();
  const carried = playlistTags(tagsState.tags, playlist.id);
  return (
    <View style={styles.chips} testID="playlist-tags">
      {carried.map((tag) => (
        <View key={tag.id} style={styles.chip} testID="playlist-tag-chip">
          <Tag size={14} color={colors.accent} />
          <Text style={styles.chipText} numberOfLines={1}>
            {tag.name}
          </Text>
          <Pressable
            testID="playlist-tag-remove"
            accessibilityRole="button"
            accessibilityLabel={t("shell.playlists.removeTag", { name: tag.name })}
            hitSlop={8}
            onPress={() => tagsState.untag(playlist.id, tag.id)}
          >
            <X size={14} color={colors.textMuted} />
          </Pressable>
        </View>
      ))}
      <Pressable
        testID="playlist-tag-add"
        accessibilityRole="button"
        accessibilityLabel={t("shell.playlists.addTag")}
        onPress={() => tagsState.openPicker(playlist)}
        style={({ pressed }) => [styles.chip, styles.addChip, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.addText}>＋ {t("shell.playlists.tag")}</Text>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 18, fontWeight: "800" },
  letter: { color: colors.textMuted, fontSize: 13, fontWeight: "800", paddingTop: spacing.md },
  choice: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48, paddingVertical: spacing.xs },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  choiceText: { flex: 1, color: colors.text, fontSize: 16, fontWeight: "600" },
  detail: { color: colors.textMuted, fontSize: 13 },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm, paddingTop: spacing.md },
  button: { minHeight: 44, paddingHorizontal: spacing.lg, borderRadius: 22, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: spacing.xs },
  submit: { backgroundColor: colors.accent },
  cancelText: { color: colors.textMuted, fontSize: 15, fontWeight: "700" },
  submitText: { color: colors.accentText, fontSize: 15, fontWeight: "800" },
  makeLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm },
  input: { flex: 1, color: colors.text, fontSize: 16, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: spacing.md, minHeight: 44 },
  stamps: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: 2 },
  stamp: { color: colors.textMuted, fontSize: 11, fontWeight: "700", borderWidth: 1, borderColor: colors.border, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, maxWidth: 140 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, paddingBottom: spacing.md },
  chip: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: 32, paddingHorizontal: spacing.md, borderRadius: 16, backgroundColor: colors.surfaceRaised, maxWidth: 220 },
  chipText: { color: colors.text, fontSize: 14, fontWeight: "600", flexShrink: 1 },
  addChip: { backgroundColor: "transparent", borderWidth: 1, borderStyle: "dashed", borderColor: colors.border },
  addText: { color: colors.accent, fontSize: 14, fontWeight: "700" },
});
