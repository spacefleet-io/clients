/**
 * ACCT-STREAM-02 on the phone and TV apps (Badger and Parrot): the stream limit question, mounted once at each app's
 * root next to the update dialog, following the app's one `StreamSlotGate`. Never a native alert.
 *
 * Drawn in the design of the desktop update modal (`@space/ui` `PromptModal`, `DesktopUpdatePrompt`) and the same as
 * the web and desktop question (`@space/ui` `stream-slot-prompt.tsx`): black/70 backdrop; a 12 dp card with the border
 * colour, the background colour, 24 dp padding and 16 dp gaps, at most 512 dp wide and 16 dp from the screen's edges;
 * the × in the top-right corner; the title row (a 20 dp device icon in the accent colour, 18/28 semibold) over the
 * message (14/20, text colour); the device list; the button row (Cancel outline, confirm filled, 36 dp high, 14 dp
 * medium), stacked with the confirm on top under 640 dp of width like the desktop's narrow layout.
 *
 * At the limit: every device playing on the profile and app, oldest first and preselected, as a radio list; the
 * confirm stops the chosen one (`{ stop: streamId }`); Cancel, the ×, and Android's back change nothing. After another
 * device took this one's place: "Playing on {device} now" with one Close button. Every text comes from
 * `@space/stream-slots` (`streamSlotPrompt`, `streamSlotText`) but the Close label (the app's own). On a TV the remote
 * starts on the preselected row and moves through the rows and the buttons, with the accent focus ring.
 */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BackHandler, Modal, Platform, Pressable, StyleSheet, TVFocusGuideView, Text, View, useWindowDimensions } from "react-native";
import { Globe, Monitor, MonitorSmartphone, Smartphone, Tv, X } from "lucide-react-native";
import {
  streamSlotPrompt,
  streamSlotText,
  type PlayingOnDevice,
  type StreamSlotAnswer,
  type StreamSlotGateState,
} from "@space/stream-slots";
import { DEFAULT_MOBILE_UI_LANGUAGE, useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { useTvOnlyScale, useTvOnlyStyles } from "../tv/tvScale";
import { useTvMenuKeyHold } from "../tv/useTvMenuKey";
import { MobileRenderBoundary } from "./mobile-render-boundary";
import { TV_FOCUS_SCALE } from "./tv-focus";

const NO_PARALLAX = { enabled: false } as const;

/** The slice of `StreamSlotGate` the prompt follows and answers. */
export type StreamSlotPromptGate = {
  subscribe: (listener: () => void) => () => void;
  getState: () => StreamSlotGateState;
  answer: (answer: StreamSlotAnswer) => void;
  dismiss: () => void;
};

export type MobileStreamSlotPromptProps = {
  gate: StreamSlotPromptGate;
  /**
   * The UI language; default the app's live one (`useTranslation`'s `i18n.language`), so the account's language once
   * applied (UX-I18N-07). Never a one-off `getCurrentLanguage()` call: the React Compiler memoizes it on this prop and
   * the prompt kept the device's language from the app's first render (issue #6428).
   */
  language?: string;
};

const log = (event: string, fields: Record<string, unknown>) => console.info(event, JSON.stringify(fields));

/** Desktop `sm:` breakpoint: under it the buttons stack, the confirm on top. */
const NARROW_WIDTH = 640;

type IconComponent = typeof Monitor;
const DEVICE_ICONS: Readonly<Record<string, IconComponent>> = { desktop: Monitor, mobile: Smartphone, tv: Tv, web: Globe };

export const MobileStreamSlotPrompt = ({ gate, language }: MobileStreamSlotPromptProps) => {
  const state = useSyncExternalStore(gate.subscribe, gate.getState, gate.getState);
  const { t, i18n } = useTranslation();
  const lang = language ?? i18n.language ?? DEFAULT_MOBILE_UI_LANGUAGE;
  if (state.kind === "asking") {
    // A stale pick re-opens the question with a fresh list: a new key starts it over on the new oldest device.
    const key = state.playingOn.map((device) => device.streamId).join(",");
    return <StreamSlotPicker key={key} playingOn={state.playingOn} language={lang} onAnswer={(answer) => gate.answer(answer)} />;
  }
  if (state.kind !== "takenOver") return null;
  const close = () => {
    log("stream_slot.prompt.dismiss", {});
    gate.dismiss();
  };
  return (
    <PromptCard
      title={streamSlotText(lang, "playingElsewhere", state.device)}
      closeLabel={t("tvShell.dialog.close")}
      onDismiss={close}
      footer={<PromptButton label={t("tvShell.dialog.close")} variant="outline" preferredFocus onPress={close} testID="stream-slot-close" />}
    />
  );
};

const StreamSlotPicker = ({
  playingOn,
  language,
  onAnswer,
}: {
  playingOn: PlayingOnDevice[];
  language: string;
  onAnswer: (answer: StreamSlotAnswer) => void;
}) => {
  const theme = useMobileShellTheme();
  const scale = useTvOnlyScale();
  const styles = useTvOnlyStyles(baseStyles);
  const tv = Platform.isTV === true;
  const prompt = useMemo(() => streamSlotPrompt(language, playingOn), [language, playingOn]);
  const [selected, setSelected] = useState<string | null>(prompt.defaultStreamId);
  useEffect(() => {
    log("stream_slot.prompt.shown", {
      devices: prompt.rows.map((row) => `${row.streamId}:${row.deviceType ?? "?"}`),
      preselected: prompt.defaultStreamId,
      tv,
    });
  }, [prompt, tv]);
  const confirm = () => {
    log("stream_slot.prompt.answer", { stop: selected });
    onAnswer(selected === null ? "playHere" : { stop: selected });
  };
  const cancel = () => {
    log("stream_slot.prompt.cancel", {});
    onAnswer("cancel");
  };
  return (
    <PromptCard
      title={prompt.title}
      message={prompt.body}
      closeLabel={prompt.cancel}
      onDismiss={cancel}
      footer={
        <>
          <PromptButton label={prompt.cancel} variant="outline" onPress={cancel} testID="stream-slot-cancel" />
          {/* The phone starts on the confirm like the desktop; the TV remote starts on the preselected row. */}
          <PromptButton label={prompt.confirm} variant="default" preferredFocus={false} onPress={confirm} testID="stream-slot-confirm" />
        </>
      }
    >
      <View accessibilityRole="radiogroup" accessibilityLabel={prompt.title} style={styles.rows}>
        {prompt.rows.map((row) => {
          const checked = row.streamId === selected;
          const Icon = DEVICE_ICONS[row.deviceType ?? ""] ?? MonitorSmartphone;
          return (
            <FocusRing key={row.streamId} radius={RADIUS_MD} tv={tv}>
              {(focused) => (
                <Pressable
                  testID={`stream-slot-row-${row.streamId}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked }}
                  accessibilityLabel={`${row.label}, ${row.since}`}
                  hasTVPreferredFocus={tv && row.streamId === prompt.defaultStreamId ? true : undefined}
                  tvParallaxProperties={tv ? NO_PARALLAX : undefined}
                  onFocus={focused.onFocus}
                  onBlur={focused.onBlur}
                  onPress={() => {
                    log("stream_slot.prompt.select", { streamId: row.streamId });
                    setSelected(row.streamId);
                  }}
                  style={({ pressed }) => [
                    styles.row,
                    { borderColor: checked ? theme.colors.accent : theme.colors.border },
                    pressed && !checked && { backgroundColor: `${theme.colors.surfaceRaised}80` },
                  ]}
                >
                  <View style={[styles.radio, { borderColor: theme.colors.accent }]}>
                    {checked ? <View style={[styles.radioDot, { backgroundColor: theme.colors.accent }]} /> : null}
                  </View>
                  <Icon size={16 * scale} color={theme.colors.textMuted} />
                  <View style={styles.rowText}>
                    <Text numberOfLines={1} style={[styles.rowLabel, { color: theme.colors.text, fontFamily: theme.font.family.sans }]}>
                      {row.label}
                    </Text>
                    <Text style={[styles.rowSince, { color: theme.colors.textMuted, fontFamily: theme.font.family.sans }]}>{row.since}</Text>
                  </View>
                </Pressable>
              )}
            </FocusRing>
          );
        })}
      </View>
    </PromptCard>
  );
};

/** The desktop `PromptModal`: backdrop, card, ×, title row, message, content, button row. */
const PromptCard = ({
  title,
  message,
  closeLabel,
  onDismiss,
  footer,
  children,
}: {
  title: string;
  message?: string;
  closeLabel: string;
  onDismiss: () => void;
  footer: React.ReactNode;
  children?: React.ReactNode;
}) => {
  const theme = useMobileShellTheme();
  const scale = useTvOnlyScale();
  const styles = useTvOnlyStyles(baseStyles);
  const tv = Platform.isTV === true;
  const { width } = useWindowDimensions();
  const narrow = width / scale < NARROW_WIDTH;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  // On TV, render in-tree with TVFocusGuideView trapping focus + hardware Back/Menu handling (same pattern as
  // TvListDialog): a native Modal on tvOS can leave the remote stuck on the first row unable to reach the footer.
  useTvMenuKeyHold("stream-slot-prompt", tv);
  useEffect(() => {
    if (!tv) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      dismissRef.current();
      return true;
    });
    return () => sub.remove();
  }, [tv]);

  const cardBody = (
    <>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <MonitorSmartphone size={20 * scale} color={theme.colors.accent} />
          <Text accessibilityRole="header" style={[styles.title, { color: theme.colors.text, fontFamily: theme.font.family.display }]}>
            {title}
          </Text>
        </View>
        {message === undefined ? null : (
          <Text testID="stream-slot-message" style={[styles.message, { color: theme.colors.text, fontFamily: theme.font.family.sans }]}>
            {message}
          </Text>
        )}
      </View>
      {children}
      {tv ? (
        <TVFocusGuideView autoFocus style={narrow ? styles.footerNarrow : styles.footerWide}>
          {footer}
        </TVFocusGuideView>
      ) : (
        <View style={narrow ? styles.footerNarrow : styles.footerWide}>{footer}</View>
      )}
      <View style={styles.closeCorner}>
        <FocusRing radius={RADIUS_MD} tv={tv}>
          {(focused) => (
            <Pressable
              testID="stream-slot-x"
              accessibilityRole="button"
              accessibilityLabel={closeLabel}
              tvParallaxProperties={tv ? NO_PARALLAX : undefined}
              onFocus={focused.onFocus}
              onBlur={focused.onBlur}
              onPress={onDismiss}
              hitSlop={8}
              style={styles.closeButton}
            >
              <X size={16 * scale} color={theme.colors.textMuted} />
            </Pressable>
          )}
        </FocusRing>
      </View>
    </>
  );

  if (tv) {
    return (
      <MobileRenderBoundary name="modal:stream-slot" onDismiss={onDismiss}>
        <View style={styles.tvBackdrop}>
          <TVFocusGuideView
            testID="stream-slot-prompt"
            autoFocus
            trapFocusUp
            trapFocusDown
            trapFocusLeft
            trapFocusRight
            accessibilityViewIsModal
            style={[styles.card, { backgroundColor: theme.colors.bg, borderColor: theme.colors.border }]}
          >
            {cardBody}
          </TVFocusGuideView>
        </View>
      </MobileRenderBoundary>
    );
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onDismiss}>
      <MobileRenderBoundary name="modal:stream-slot" onDismiss={onDismiss}>
        <View style={styles.backdrop}>
          <View
            testID="stream-slot-prompt"
            accessibilityViewIsModal
            style={[styles.card, { backgroundColor: theme.colors.bg, borderColor: theme.colors.border }]}
          >
            {cardBody}
          </View>
        </View>
      </MobileRenderBoundary>
    </Modal>
  );
};

type FocusHandlers = { onFocus?: () => void; onBlur?: () => void };

/**
 * The desktop `focus-visible:ring-2 ring-ring ring-offset-2`, for the TV remote only: a 2 dp ring 2 dp outside the
 * control (soft white on accent-filled buttons so it stands out against the fill, accent on dark controls, UX-TV-35),
 * laid outside its box (negative margin) so it never moves the layout; the focused control also grows slightly like
 * every TV button (UX-TV-17). A phone has no ring.
 */
const FocusRing = ({
  tv,
  radius,
  filled = false,
  children,
}: {
  tv: boolean;
  radius: number;
  filled?: boolean;
  children: (handlers: FocusHandlers) => React.ReactNode;
}) => {
  const theme = useMobileShellTheme();
  const scale = useTvOnlyScale();
  const styles = useTvOnlyStyles(baseStyles);
  const [focused, setFocused] = useState(false);
  if (!tv) return <>{children({})}</>;
  const ringColor = filled ? theme.colors.text : theme.colors.accent;
  return (
    <View
      style={[
        styles.ring,
        { borderRadius: (radius + RING_OUTSET) * scale, borderColor: focused ? ringColor : "transparent" },
        focused && { transform: [{ scale: TV_FOCUS_SCALE }] },
      ]}
    >
      {children({ onFocus: () => setFocused(true), onBlur: () => setFocused(false) })}
    </View>
  );
};

/** The desktop `Button` at `size="sm"`: `default` (filled accent) or `outline`. */
const PromptButton = ({
  label,
  variant,
  onPress,
  testID,
  preferredFocus = false,
}: {
  label: string;
  variant: "default" | "outline";
  onPress: () => void;
  testID: string;
  /** TV: the remote starts here (the notice's only button). */
  preferredFocus?: boolean;
}) => {
  const theme = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  const tv = Platform.isTV === true;
  const filled = variant === "default";
  return (
    <FocusRing radius={RADIUS_MD} tv={tv} filled={filled}>
      {(focused) => (
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={label}
          hasTVPreferredFocus={tv && preferredFocus ? true : undefined}
          tvParallaxProperties={tv ? NO_PARALLAX : undefined}
          onFocus={focused.onFocus}
          onBlur={focused.onBlur}
          onPress={onPress}
          style={({ pressed }) => [
            styles.button,
            filled
              ? { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent }
              : { backgroundColor: pressed ? theme.colors.surfaceRaised : theme.colors.bg, borderColor: theme.colors.border },
            filled && pressed && { opacity: 0.9 },
          ]}
        >
          <Text style={[styles.buttonLabel, { color: filled ? theme.accentTextHex : theme.colors.text, fontFamily: theme.font.family.sans }]}>
            {label}
          </Text>
        </Pressable>
      )}
    </FocusRing>
  );
};

/** `rounded-md` = `--radius` (0.85rem) − 2px. */
const RADIUS_MD = 11.6;
/** Ring 2 dp wide, 2 dp off the control. */
const RING_WIDTH = 2;
const RING_OUTSET = 4;

const baseStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", alignItems: "center", padding: 16 },
  tvBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", alignItems: "center", padding: 16 },
  card: {
    width: "100%",
    maxWidth: 512,
    borderRadius: 12,
    borderWidth: 1,
    padding: 24,
    gap: 16,
    // shadow-lg
    shadowColor: "#000",
    shadowOpacity: 0.1,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  header: { gap: 4 },
  // Leaves room for the × like the desktop title, which runs under it only on a long line.
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 24 },
  title: { flexShrink: 1, fontSize: 18, lineHeight: 28, fontWeight: "600" },
  message: { fontSize: 14, lineHeight: 20 },
  rows: { gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderRadius: RADIUS_MD, paddingHorizontal: 12, paddingVertical: 8 },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  rowText: { flexShrink: 1, minWidth: 0 },
  rowLabel: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
  rowSince: { fontSize: 12, lineHeight: 16 },
  footerNarrow: { flexDirection: "column-reverse", gap: 8 },
  footerWide: { flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 },
  closeCorner: { position: "absolute", top: 16, right: 16 },
  closeButton: { padding: 4, borderRadius: RADIUS_MD },
  ring: { margin: -RING_OUTSET, padding: RING_OUTSET - RING_WIDTH, borderWidth: RING_WIDTH },
  button: { height: 36, paddingHorizontal: 12, borderRadius: RADIUS_MD, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  buttonLabel: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
});
