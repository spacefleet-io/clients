// Long lists that stay smooth (PAR-PERF-01): the library's Songs and Artists and a genre's songs can hold 100,000 rows.
// Every row of such a list has one known height, so the list places any row without drawing the ones before it
// (`getItemLayout`), and it draws only a few screens around the one showing. The row's height follows the phone's
// text size (UX-A11Y-05): it is the tallest of the row's picture and its two lines of text at that size.
//
// Only drawing is windowed: the list's `data` is always the whole sorted and filtered library.
import React, { useCallback, useMemo, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { spacing } from "../theme";

/** Room for one line of text: Android's default line spacing is ~1.17 times the font size, rounded up here. */
const LINE_SPACING = 1.2;

/**
 * The height of a row holding a `picture` (its size) beside a title and one line under it, padded `padY` above and
 * below. The text block is sized for the largest text the phone asks for, so the text is never cut.
 */
export const fixedRowHeight = ({ picture, padY, fontSizes, fontScale }: { picture: number; padY: number; fontSizes: readonly number[]; fontScale: number }): number =>
  2 * padY + Math.max(picture, Math.ceil(fontSizes.reduce((sum, size) => sum + size, 0) * LINE_SPACING * Math.max(1, fontScale)));

/** Drawing limits of a long list: ~one screen at first, then batches of a dozen rows, five screens above and below. */
export const LONG_LIST_WINDOW = { initialNumToRender: 14, maxToRenderPerBatch: 12, windowSize: 11 } as const;

/**
 * The space between two rows. A separator, not the list's `gap`: the list stands blank spacers in for the rows it does
 * not draw, and a `gap` would add space around those too, moving every row off the place `getItemLayout` gives it.
 */
const RowGap = () => <View style={{ height: spacing.xs }} />;

/**
 * The FlatList props of a list whose rows are all `rowHeight` tall, `gap` apart (the theme's small gap unless told
 * otherwise; 0 for rows that touch), under `paddingTop` and a header of any height: the window, the gap between rows
 * and `getItemLayout`. The header goes in a View given `onHeaderLayout`, which keeps the header's height in the rows'
 * places.
 */
export const useFixedRowLayout = ({ rowHeight, paddingTop, gap = spacing.xs }: { rowHeight: number; paddingTop: number; gap?: 0 | typeof spacing.xs }) => {
  const [headerHeight, setHeaderHeight] = useState(0);
  const onHeaderLayout = useCallback((event: LayoutChangeEvent) => setHeaderHeight(event.nativeEvent.layout.height), []);
  const list = useMemo(() => {
    const length = rowHeight + gap;
    return {
      ...LONG_LIST_WINDOW,
      ItemSeparatorComponent: gap ? RowGap : undefined,
      getItemLayout: (_data: ArrayLike<unknown> | null | undefined, index: number) => ({ length, offset: paddingTop + headerHeight + index * length, index }),
    };
  }, [rowHeight, paddingTop, gap, headerHeight]);
  return { list, onHeaderLayout };
};
