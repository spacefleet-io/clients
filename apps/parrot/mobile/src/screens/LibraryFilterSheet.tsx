// The phone's Filter sheet (PAR-LIB-06, PAR-LIB-08): genre, decade, the "Show only" flags and, on Songs, a From / To
// range for each number field. The Library tab filters its open list with it; a playlist that keeps itself up to date
// changes its filters with it (PAR-PL-07).
import React, { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import {
  MobileLibraryFilterPicker,
  MobileLibraryPills,
  MobileLibrarySheet,
  MobileLibrarySheetButtons,
  MobileLibrarySheetSection,
} from "@space/mobile-shell/library-row";
import { useTranslation } from "@space/mobile-shell/i18n";
import {
  formatParrotSongFieldValue,
  namedParrotSongSort,
  parrotLibraryDecadeOptions,
  parrotLibraryGenreOptions,
  parrotSongFieldBounds,
  parrotSongFieldName,
  parrotSongRange,
  parrotSongRangeFields,
  parseParrotSongFieldValue,
  PARROT_LIBRARY_FILTERS,
  type ParrotLibraryContext,
  type ParrotLibraryFilters,
  type ParrotLibraryTab,
  type ParrotSongFieldDef,
  type ParrotSongFieldId,
  type ParrotSongOrder,
  type ParrotSongRange,
} from "@space/parrot-core";
import { colors, spacing } from "../theme";

/** A range filter's two boxes as typed, kept apart from the draft so a half-typed "3:" stays (PAR-LIB-08). */
type RangeText = Partial<Record<ParrotSongFieldId, { min: string; max: string }>>;
const rangeTextOf = (ranges: ParrotLibraryFilters["ranges"], defs: readonly ParrotSongFieldDef[]): RangeText =>
  Object.fromEntries(
    Object.entries(ranges ?? {}).map(([field, range]) => {
      const id = field as ParrotSongFieldId;
      const end = (value: number | undefined) => (value === undefined ? "" : formatParrotSongFieldValue(id, value, defs));
      return [id, { min: end(range?.min), max: end(range?.max) }];
    })
  );

/**
 * The phone's Songs sheets offer the number fields: the built-in ones (year, length, BPM) and the user's own number
 * fields (PAR-FIELD-01, PAR-FIELD-02: phone). Dates, choices, yes/no and notes stay on the computer.
 */
export const phoneRangeFields = (defs: readonly ParrotSongFieldDef[]) => parrotSongRangeFields(defs.filter((def) => def.kind === "number"));

/**
 * The phone's number sorts with no named line in the Sort sheet (PAR-LIB-08: no columns to click on the phone): each
 * number field's other direction ("Release year (oldest first)", "Shortest first"), and both directions of BPM and of
 * each of the user's number fields. The Songs tab and a playlist that keeps itself up to date both offer them (PAR-PL-07).
 */
export const extraSongOrders = (defs: readonly ParrotSongFieldDef[]): ParrotSongOrder[] =>
  phoneRangeFields(defs).flatMap((field) => (["asc", "desc"] as const).map((dir) => ({ field, dir })).filter((order) => !namedParrotSongSort(order)));

type Flag = "liked" | "lyrics" | "lossless";

/** What a list's Filter sheet offers: only a pick with two or more choices shows (UX-LIB-01). */
export type LibraryFilterOptions = {
  genres: string[];
  decades: number[];
  flags: Flag[];
  /** Songs: a range for each number field some song has a value for, or that is on (PAR-LIB-08). */
  rangeFields: ParrotSongFieldId[];
  /** Each range field's lowest and highest value, the boxes' hints. */
  rangeBounds: Partial<Record<ParrotSongFieldId, { min: number; max: number } | null>>;
};

export const libraryFilterOptions = (
  tab: ParrotLibraryTab,
  context: Pick<ParrotLibraryContext, "albums" | "songs" | "genreIndex" | "songFields">,
  filters: ParrotLibraryFilters
): LibraryFilterOptions => {
  const allowed: readonly string[] = PARROT_LIBRARY_FILTERS[tab];
  const fields = tab === "songs" ? phoneRangeFields(context.songFields ?? []) : [];
  const rangeBounds = Object.fromEntries(fields.map((field) => [field, parrotSongFieldBounds(context.songs, field)]));
  return {
    genres: parrotLibraryGenreOptions(tab, context),
    decades: parrotLibraryDecadeOptions(tab, context),
    flags: (["liked", "lyrics", "lossless"] as const).filter((flag) => allowed.includes(flag)),
    rangeFields: fields.filter((field) => rangeBounds[field] || filters.ranges?.[field]),
    rangeBounds,
  };
};

/** Whether the sheet has anything to offer. */
export const hasLibraryFilterOptions = (options: LibraryFilterOptions) =>
  options.genres.length >= 2 || options.decades.length >= 2 || options.flags.length > 0 || options.rangeFields.length > 0;

type LibraryFilterSheetProps = {
  visible: boolean;
  onClose: () => void;
  title: string;
  testID: string;
  /** The filters on now: the sheet opens on them. */
  filters: ParrotLibraryFilters;
  options: LibraryFilterOptions;
  songFields: readonly ParrotSongFieldDef[];
  onApply: (filters: ParrotLibraryFilters) => void;
};

export const LibraryFilterSheet = ({ visible, onClose, title, testID, filters, options, songFields, onApply }: LibraryFilterSheetProps) => {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState<ParrotLibraryFilters>(filters);
  const [rangeText, setRangeText] = useState<RangeText>({});
  // Each opening starts from the filters on now.
  const [open, setOpen] = useState(false);
  if (open !== visible) {
    setOpen(visible);
    if (visible) {
      setDraft(filters);
      setRangeText(rangeTextOf(filters.ranges, songFields));
    }
  }
  const { genres, decades, flags, rangeFields, rangeBounds } = options;
  const typed = (field: ParrotSongFieldId, end: "min" | "max") => parseParrotSongFieldValue(field, rangeText[field]?.[end] ?? "", songFields);
  const fieldName = (field: ParrotSongFieldId) => parrotSongFieldName(field, songFields, (key) => t(`shell.${key}`));
  const rangeInvalid = rangeFields.some((field) => typed(field, "min") === null || typed(field, "max") === null);
  const apply = () => {
    const { ranges: kept, ...rest } = draft;
    // A range this sheet does not offer (a date, set on a computer) stays as it is; only Reset clears it.
    const ranges: Partial<Record<ParrotSongFieldId, ParrotSongRange>> = { ...kept };
    for (const field of rangeFields) {
      const range = parrotSongRange(typed(field, "min") ?? undefined, typed(field, "max") ?? undefined);
      if (range) ranges[field] = range;
      else delete ranges[field];
    }
    onApply(Object.keys(ranges).length > 0 ? { ...rest, ranges } : rest);
  };
  const more = (count: number) => t("parrot.library.more", { count });
  return (
    <MobileLibrarySheet
      visible={visible}
      onClose={onClose}
      title={title}
      testID={testID}
      footer={
        <MobileLibrarySheetButtons
          secondary={{
            label: t("shell.library.filterReset"),
            onPress: () => {
              setDraft({});
              setRangeText({});
            },
            testID: "library-filter-reset",
          }}
          primary={{ label: t("shell.library.filterApply"), onPress: apply, disabled: rangeInvalid, testID: "library-filter-apply" }}
        />
      }
    >
      {genres.length >= 2 ? (
        <MobileLibrarySheetSection label={t("shell.library.filterGenre")} testID="library-filter-genre">
          <MobileLibraryFilterPicker
            options={genres.map((genre) => ({ value: genre, label: genre }))}
            selected={draft.genre ? [draft.genre] : []}
            onChange={(next) => setDraft({ ...draft, genre: next[0] })}
            single
            searchPlaceholder={t("parrot.library.searchGenres")}
            emptyText={t("parrot.library.noMatch")}
            language={i18n.language}
            moreLabel={more}
            testID="library-genre-picker"
          />
        </MobileLibrarySheetSection>
      ) : null}
      {decades.length >= 2 ? (
        <MobileLibrarySheetSection label={t("shell.library.filterDecade")} testID="library-filter-decade">
          <MobileLibraryFilterPicker
            options={decades.map((decade) => ({ value: String(decade), label: t("shell.library.decade", { decade }) }))}
            selected={draft.decade !== undefined ? [String(draft.decade)] : []}
            onChange={(next) => setDraft({ ...draft, decade: next[0] ? Number(next[0]) : undefined })}
            single
            searchPlaceholder={t("parrot.library.searchGenres")}
            emptyText={t("parrot.library.noMatch")}
            language={i18n.language}
            moreLabel={more}
            testID="library-decade-picker"
          />
        </MobileLibrarySheetSection>
      ) : null}
      {flags.length > 0 ? (
        <MobileLibrarySheetSection label={t("shell.library.filterShowOnly")} testID="library-filter-flags">
          <MobileLibraryPills
            pills={flags.map((flag) => ({
              id: flag,
              label: t(`shell.library.filter${flag[0]!.toUpperCase()}${flag.slice(1)}`),
              on: !!draft[flag],
              onPress: () => setDraft({ ...draft, [flag]: draft[flag] ? undefined : true }),
              testID: `library-flag-${flag}`,
            }))}
          />
        </MobileLibrarySheetSection>
      ) : null}
      {rangeFields.map((field) => (
        <MobileLibrarySheetSection key={field} label={fieldName(field)} testID={`library-filter-range-${field}`}>
          <View style={styles.range}>
            {(["min", "max"] as const).map((end) => {
              const bound = rangeBounds[field]?.[end];
              const label = t(end === "min" ? "shell.library.rangeFrom" : "shell.library.rangeTo");
              const invalid = typed(field, end) === null;
              return (
                <View key={end} style={styles.rangeEnd}>
                  <Text style={styles.rangeLabel}>{label}</Text>
                  <TextInput
                    value={rangeText[field]?.[end] ?? ""}
                    onChangeText={(text) => setRangeText((now) => ({ ...now, [field]: { min: now[field]?.min ?? "", max: now[field]?.max ?? "", [end]: text } }))}
                    placeholder={bound === undefined ? undefined : formatParrotSongFieldValue(field, bound, songFields)}
                    placeholderTextColor={colors.textMuted}
                    keyboardType={field === "duration" || field.startsWith("f:") ? "numbers-and-punctuation" : "number-pad"}
                    accessibilityLabel={`${fieldName(field)} ${label}`}
                    autoCorrect={false}
                    style={[styles.rangeInput, invalid && styles.rangeInvalid]}
                    testID={`library-range-${field}-${end}`}
                  />
                </View>
              );
            })}
          </View>
        </MobileLibrarySheetSection>
      ))}
    </MobileLibrarySheet>
  );
};

const styles = StyleSheet.create({
  range: { flexDirection: "row", gap: spacing.md },
  rangeEnd: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rangeLabel: { color: colors.textMuted, fontSize: 14 },
  rangeInput: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    paddingHorizontal: 12,
    fontSize: 15,
    fontVariant: ["tabular-nums"],
  },
  rangeInvalid: { borderColor: colors.danger },
});
