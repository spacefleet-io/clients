/**
 * The phone's notice tab and the history it opens (UX-NOTICE-04). It floats over the page against the right edge of
 * the screen, so no page moves (UX-NOTICE-01): a thin grey line at rest; when something unread is there it grows into a
 * small tab with the bell and the number of unread entries ("9+" above 9, UX-NOTICE-12), and nudges left when more
 * arrives. A tap or a drag left opens the history, sliding in from the right over a dark scrim; tapping the scrim closes
 * it. Opening it marks every entry seen, and so does an entry arriving while it is open. Entries are drawn from their
 * text keys in the language of the moment (UX-NOTICE-13); an entry's button follows its target, the cross removes it.
 * The colours are the app's own theme, so Badger and Parrot each keep their accent. On Android the tab's box is kept
 * out of the system's edge "back" gesture while the tab is shown, so a drag that starts on it opens the history.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Modal, PanResponder, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaInsetsContext, SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Bell, X } from "lucide-react-native";
import { badgeLabel, type HistoryEntry, type NoticeHistory } from "@space/notify-core/history";
import { partText, titleText, type Translate } from "@space/notify-core/texts";
import { useEdgeGestureExclusion } from "../edge-gesture";
import { useTranslation } from "../i18n";
import { noticeEntryTime, useNoticeHistory } from "../notice-history";
import { useMobileShellTheme } from "../theme";
import { MobileIconButton } from "./mobile-icon-button";
import {
  NOTICE_LINE,
  NOTICE_MORPH_MS,
  NOTICE_NUDGE_CYCLES,
  NOTICE_NUDGE_STEPS,
  NOTICE_SCRIM_COLOR,
  NOTICE_SHEET_CLOSE_MS,
  NOTICE_SHEET_OPEN_MS,
  NOTICE_SHEET_RADIUS,
  NOTICE_SHEET_SHARE,
  NOTICE_TAB,
  NOTICE_TAB_HIT,
  NOTICE_TAB_TOP,
  isLeftDrag,
  shouldNudge,
  shouldOpenFromDrag,
} from "./mobile-notice-tab-motion";

export type MobileNoticeBellProps = {
  /** `null` before sign-in: the tab opens an empty history. */
  history: NoticeHistory | null;
  /** Follows an entry's button or target; the history closes first. */
  onOpenTarget?: (target: string) => void;
};

export const MobileNoticeBell = ({ history, onOpenTarget }: MobileNoticeBellProps) => {
  const { t, i18n } = useTranslation();
  const tr: Translate = (key, vars) => t(key, vars);
  const [open, setOpen] = useState(false);
  const entries = useNoticeHistory(history);
  useEffect(() => {
    if (open) history?.markAllRead();
  }, [open, history, entries]);
  const unread = entries.filter((entry) => !entry.read).length;
  const show = useCallback(() => {
    console.info("notify.tab.open", JSON.stringify({ unread }));
    setOpen(true);
  }, [unread]);
  const close = useCallback(() => setOpen(false), []);
  const label = unread > 0 ? `${t("notify.bell")}, ${t("notify.unread", { count: unread })}` : t("notify.bell");
  return (
    <>
      {open ? null : <MobileNoticeTab unread={unread} label={label} onOpen={show} />}
      <MobileNoticeHistory
        visible={open}
        entries={entries}
        t={tr}
        language={i18n.language}
        onClose={close}
        onRemove={(id) => history?.remove(id)}
        onClearAll={() => history?.clearAll()}
        onOpenTarget={
          onOpenTarget
            ? (target) => {
                setOpen(false);
                onOpenTarget(target);
              }
            : undefined
        }
      />
    </>
  );
};

type MobileNoticeTabProps = { unread: number; label: string; onOpen: () => void };

/** The line on the right edge that grows into a tab with the bell and the count while something is unread. */
const MobileNoticeTab = ({ unread, label, onOpen }: MobileNoticeTabProps) => {
  const theme = useMobileShellTheme();
  const insets = useSafeAreaInsets();
  const raised = unread > 0;
  const badge = badgeLabel(unread);
  const [morph] = useState(() => new Animated.Value(raised ? 1 : 0));
  const [nudge] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(morph, { toValue: raised ? 1 : 0, duration: NOTICE_MORPH_MS, useNativeDriver: false }).start();
  }, [raised, morph]);
  // Starts at the count the tab first draws with, so a tab that comes back after the history closes stays still.
  const previous = useRef(unread);
  useEffect(() => {
    const grew = shouldNudge(previous.current, unread, false);
    previous.current = unread;
    if (!grew) return;
    console.info("notify.tab.nudge", JSON.stringify({ unread }));
    const cycle = Animated.sequence(
      NOTICE_NUDGE_STEPS.map(([toValue, duration]) => Animated.timing(nudge, { toValue, duration, useNativeDriver: true })),
    );
    const loop = Animated.loop(cycle, { iterations: NOTICE_NUDGE_CYCLES });
    loop.start();
    return () => {
      loop.stop();
      nudge.setValue(0);
    };
  }, [unread, nudge]);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => isLeftDrag(gesture.dx, gesture.dy),
        onPanResponderRelease: (_event, gesture) => {
          if (shouldOpenFromDrag(gesture.dx)) openRef.current();
        },
      }),
    [],
  );
  const hit = useRef(null);
  useEdgeGestureExclusion(hit, "notice-tab");
  const pillStyle = {
    width: morph.interpolate({ inputRange: [0, 1], outputRange: [NOTICE_LINE.width, NOTICE_TAB.width] }),
    height: morph.interpolate({ inputRange: [0, 1], outputRange: [NOTICE_LINE.height, NOTICE_TAB.height] }),
    borderTopLeftRadius: morph.interpolate({ inputRange: [0, 1], outputRange: [NOTICE_LINE.radius, NOTICE_TAB.radius] }),
    borderBottomLeftRadius: morph.interpolate({ inputRange: [0, 1], outputRange: [NOTICE_LINE.radius, NOTICE_TAB.radius] }),
    backgroundColor: morph.interpolate({ inputRange: [0, 1], outputRange: [NOTICE_LINE.color, theme.colors.surfaceRaised] }),
    borderColor: raised ? theme.colors.accent : "transparent",
  };
  return (
    <Animated.View
      ref={hit}
      // Kept as a real native view: Fabric would otherwise flatten it and the edge exclusion would have no view.
      collapsable={false}
      {...pan.panHandlers}
      style={[styles.tabHit, { top: insets.top + NOTICE_TAB_TOP, transform: [{ translateX: nudge }] }]}
      testID="notice-tab"
    >
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.tabPress}
        testID="nav-notifications"
      >
        <Animated.View style={[styles.pill, pillStyle]} testID={raised ? "notice-tab-raised" : "notice-tab-line"}>
          {raised ? <Bell size={NOTICE_TAB.icon} color={theme.colors.accent} /> : null}
          {badge ? (
            <View pointerEvents="none" style={[styles.count, { backgroundColor: theme.colors.accent }]} testID="nav-notifications-count">
              <Text style={[styles.countText, { color: theme.colors.bg }]}>{badge}</Text>
            </View>
          ) : null}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
};

type MobileNoticeHistoryProps = {
  visible: boolean;
  entries: readonly HistoryEntry[];
  t: Translate;
  language: string;
  onClose: () => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onOpenTarget?: (target: string) => void;
};

/** The history sheet from the right: newest first, each entry with its time, its button when it leads somewhere, and a cross. */
const MobileNoticeHistory = ({ visible, entries, t, language, onClose, onRemove, onClearAll, onOpenTarget }: MobileNoticeHistoryProps) => {
  const theme = useMobileShellTheme();
  const { width } = useWindowDimensions();
  const sheetWidth = width * NOTICE_SHEET_SHARE;
  // Stays mounted until the slide out ends, so closing is seen too.
  const [mounted, setMounted] = useState(visible);
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (visible) setMounted(true);
    const motion = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? NOTICE_SHEET_OPEN_MS : NOTICE_SHEET_CLOSE_MS,
      useNativeDriver: true,
    });
    motion.start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
    return () => motion.stop();
  }, [visible, progress]);
  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [sheetWidth * 1.02 + 30, 0] });
  return (
    <Modal visible={mounted} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      {/* A Modal is its own window that runs under the status bar: measure the bars there, not in the app's window.
          An Android app that is not edge to edge reports no top inset even there, so the status bar height is the floor. */}
      <SafeAreaProvider>
        <SafeAreaInsetsContext.Consumer>
          {(insets) => (
            <View style={styles.layer}>
              <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: NOTICE_SCRIM_COLOR, opacity: progress }]}>
                <Pressable
                  style={StyleSheet.absoluteFill}
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel={t("notify.close")}
                  testID="notice-history-close"
                />
              </Animated.View>
              <Animated.View
                style={[
                  styles.sheet,
                  {
                    top: Math.max(insets?.top ?? 0, Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0),
                    width: sheetWidth,
                    paddingBottom: insets?.bottom ?? 0,
                    backgroundColor: theme.colors.surface,
                    transform: [{ translateX }],
                  },
                ]}
                testID="notice-history"
              >
                <View style={styles.top}>
                  <View style={styles.heading}>
                    <Text style={[styles.title, { color: theme.colors.text }]} accessibilityRole="header">
                      {t("notify.title")}
                    </Text>
                    <Text style={[styles.subtitle, { color: theme.colors.textMuted }]}>{t("notify.recent", { count: entries.length })}</Text>
                  </View>
                  {entries.length > 0 ? (
                    <Pressable onPress={onClearAll} accessibilityRole="button" hitSlop={8} style={styles.clearAll} testID="notice-history-clear">
                      <Text style={[styles.clearAllText, { color: theme.colors.accent }]}>{t("notify.clearAll")}</Text>
                    </Pressable>
                  ) : null}
                </View>
                {entries.length === 0 ? (
                  <View style={styles.empty}>
                    <Text style={[styles.emptyText, { color: theme.colors.textMuted }]} testID="notice-history-empty">
                      {t("notify.empty")}
                    </Text>
                  </View>
                ) : (
                  <ScrollView contentContainerStyle={styles.list}>
                    {entries.map((entry) => {
                      const title = titleText(t, entry);
                      const message = partText(t, entry.message);
                      const target = entry.action?.target ?? entry.target;
                      return (
                        <View key={entry.id} style={[styles.entry, { backgroundColor: theme.colors.surfaceRaised }]} testID={`notice-entry-${entry.key}`}>
                          <View style={styles.entryBody}>
                            <Text style={[styles.entryTitle, { color: theme.colors.text }]}>{title}</Text>
                            {message ? <Text style={[styles.entryMessage, { color: theme.colors.textMuted }]}>{message}</Text> : null}
                            <Text style={[styles.entryTime, { color: theme.colors.textDim }]}>{noticeEntryTime(entry.timestamp, language)}</Text>
                            {target && onOpenTarget ? (
                              <Pressable
                                onPress={() => onOpenTarget(target)}
                                accessibilityRole="button"
                                hitSlop={8}
                                style={styles.entryOpen}
                                testID={`notice-entry-open-${entry.key}`}
                              >
                                <Text style={[styles.entryOpenText, { color: theme.colors.accent }]}>
                                  {entry.action ? partText(t, entry.action.label) : t("notify.open")}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                          <MobileIconButton label={t("notify.remove")} onPress={() => onRemove(entry.id)} testID={`notice-entry-remove-${entry.key}`}>
                            <X size={18} color={theme.colors.textMuted} />
                          </MobileIconButton>
                        </View>
                      );
                    })}
                  </ScrollView>
                )}
              </Animated.View>
            </View>
          )}
        </SafeAreaInsetsContext.Consumer>
      </SafeAreaProvider>
    </Modal>
  );
};

const styles = StyleSheet.create({
  // Above the pages and the tab bar, under a toast (z 20) that may slide over it.
  tabHit: {
    position: "absolute",
    right: 0,
    width: NOTICE_TAB_HIT.width,
    height: NOTICE_TAB_HIT.height,
    zIndex: 15,
    elevation: 15,
  },
  tabPress: { flex: 1, flexDirection: "row", justifyContent: "flex-end", alignItems: "center" },
  pill: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRightWidth: 0,
  },
  count: {
    position: "absolute",
    top: -7,
    left: -8,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  // 11 pt is the phone's floor (UX-A11Y-05); the circle keeps the header bell's old 18pt size to hold it.
  countText: { fontSize: 11, fontWeight: "900" },
  layer: { flex: 1 },
  sheet: {
    position: "absolute",
    right: 0,
    bottom: 0,
    borderTopLeftRadius: NOTICE_SHEET_RADIUS,
    borderBottomLeftRadius: NOTICE_SHEET_RADIUS,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.55,
    shadowRadius: 30,
    shadowOffset: { width: -10, height: 0 },
    elevation: 16,
  },
  top: { flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 4, paddingTop: 14, paddingBottom: 8, gap: 4 },
  heading: { flex: 1, gap: 2 },
  title: { fontSize: 20, fontWeight: "800" },
  subtitle: { fontSize: 13 },
  clearAll: { paddingHorizontal: 12, paddingVertical: 12 },
  clearAllText: { fontSize: 14, fontWeight: "700" },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  emptyText: { fontSize: 15 },
  list: { paddingHorizontal: 12, paddingVertical: 6, gap: 12 },
  entry: { flexDirection: "row", alignItems: "flex-start", borderRadius: 12, paddingLeft: 12, paddingVertical: 2 },
  entryBody: { flex: 1, paddingVertical: 8, gap: 3 },
  entryTitle: { fontSize: 15, fontWeight: "800" },
  entryMessage: { fontSize: 14 },
  entryTime: { fontSize: 12 },
  entryOpen: { alignSelf: "flex-start", paddingVertical: 6 },
  entryOpenText: { fontSize: 14, fontWeight: "700" },
});
