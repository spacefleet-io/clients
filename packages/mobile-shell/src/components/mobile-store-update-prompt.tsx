/**
 * REL-UPD-09 on the phone and TV apps (Badger and Parrot): "Badger 0.1.10 is available. Update?" for an install that
 * came from the App Store or Google Play, mounted once at each app's root. Update opens the store's page of the app,
 * which does the updating; the app never installs anything here (a hand-installed APK has its own updater, REL-UPD-06).
 *
 * It asks our API which version the store has at launch, every 15 minutes while active, and on return to the
 * foreground 15 minutes or more after the last check. "Later" (and Android's back) holds the question for a day. It
 * never opens over playback, nor when the update-required screen already stands (REL-CD-29).
 */
import React, { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Modal, Platform, StyleSheet, TVFocusGuideView, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { mobileClientPlatform, nativeAppInfo } from "@space/mobile-media-proxy/app-info";
import { getLatestStoreVersion } from "@space/shared/api";
import type { AndroidApp } from "@space/shared/androidRepo";
import { compareVersions, getAppUpdateRequired } from "@space/shared/appVersion";
import { useTranslation } from "../i18n";
import { scopeLogger } from "../logger";
import { useMobileShellTheme } from "../theme";
import { useTvOnlyStyles } from "../tv/tvScale";
import { useTvMenuKeyHold } from "../tv/useTvMenuKey";
import { deviceUpdateSource, openUpdateSource, type UpdateSource } from "../updateSource";
import { MobileButtonFace } from "./mobile-button-face";
import { MobileRenderBoundary } from "./mobile-render-boundary";

const log = scopeLogger("store-update");
const DAY_MS = 24 * 60 * 60 * 1000;
/** REL-UPD-09: minimum gap and periodic interval between automatic store-version checks. */
export const STORE_UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** When "Later" was last pressed (ms), per app. */
export const storeUpdateHeldKey = (app: AndroidApp) => `sf_store_update_held_${app}`;

export type MobileStoreUpdatePromptProps = {
  app: AndroidApp;
  /** Read at the moment of asking: a question never covers a playing title. Must be a stable function. */
  isPlaying: () => boolean;
};

type Offer = { version: string; source: UpdateSource };

/** The newer version this install's own store has, or null: nothing newer, not a store install, not known. */
const findOffer = async (app: AndroidApp, language: string): Promise<Offer | null> => {
  const source = deviceUpdateSource(app, language);
  if (source.kind !== "appstore" && source.kind !== "play") return null;
  const installed = nativeAppInfo().version;
  if (!installed) return null;
  const platform = mobileClientPlatform(Platform);
  const { version } = await getLatestStoreVersion(app, platform);
  log.info("store_update_checked", { app, platform, installed, store: version });
  return version && compareVersions(version, installed) > 0 ? { version, source } : null;
};

const isHeld = async (app: AndroidApp): Promise<boolean> => {
  const age = Date.now() - Number(await AsyncStorage.getItem(storeUpdateHeldKey(app)));
  // A negative age is a device clock set back since: the hold no longer means anything.
  return age >= 0 && age < DAY_MS;
};

export const MobileStoreUpdatePrompt = ({ app, isPlaying }: MobileStoreUpdatePromptProps) => {
  const { t, i18n } = useTranslation();
  const theme = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [storeFailed, setStoreFailed] = useState(false);
  const languageRef = useRef(i18n.language);
  useEffect(() => {
    languageRef.current = i18n.language;
  }, [i18n.language]);
  const tv = Platform.isTV === true;
  const laterRef = useRef<() => void>(() => {});
  useTvMenuKeyHold("store-update-prompt", tv && offer !== null);
  useEffect(() => {
    if (!tv || !offer) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      laterRef.current();
      return true;
    });
    return () => sub.remove();
  }, [tv, offer]);

  useEffect(() => {
    let active = true;
    let checking = false;
    let lastCheckAt: number | null = null;
    const check = async () => {
      const now = Date.now();
      if (checking || (lastCheckAt !== null && now - lastCheckAt >= 0 && now - lastCheckAt < STORE_UPDATE_CHECK_INTERVAL_MS)) return;
      checking = true;
      try {
        if (await isHeld(app)) return;
        const found = await findOffer(app, languageRef.current);
        if (!active || getAppUpdateRequired()) return;
        // Not recorded as checked: the next return to the foreground asks again.
        if (found && isPlaying()) {
          log.info("store_update_waits_for_playback", { app, version: found.version });
          return;
        }
        lastCheckAt = now;
        if (!found) return;
        log.info("store_update_offered", { app, version: found.version, kind: found.source.kind });
        setStoreFailed(false);
        setOffer(found);
      } catch (error) {
        log.warn("store_update_check_failed", { app, message: String(error) });
      } finally {
        checking = false;
      }
    };
    void check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === undefined || AppState.currentState === "active") void check();
    }, STORE_UPDATE_CHECK_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [app, isPlaying]);

  if (!offer) return null;
  const names = { app: app === "badger" ? "Badger" : "Parrot", version: offer.version };
  const later = () => {
    log.info("store_update_later", { app, version: offer.version });
    setOffer(null);
    AsyncStorage.setItem(storeUpdateHeldKey(app), String(Date.now())).catch((error: unknown) =>
      log.warn("store_update_hold_failed", { app, message: String(error) })
    );
  };
  laterRef.current = later;
  const update = async () => {
    if (await openUpdateSource(offer.source)) setOffer(null);
    else setStoreFailed(true);
  };
  const cardBody = (
    <>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.colors.text, fontFamily: theme.font.family.display }]}>
        {t("appUpdate.offer.title", names)}
      </Text>
      <Text testID="store-update-body" style={[styles.body, { color: theme.colors.textMuted, fontFamily: theme.font.family.sans }]}>
        {storeFailed ? t(`appUpdate.how.${offer.source.kind}`, names) : t("appUpdate.offer.body", names)}
      </Text>
      <View style={styles.actions}>
        <MobileButtonFace
          testID="store-update-later"
          variant="secondary"
          label={t("appUpdate.offer.later")}
          onPress={later}
          style={styles.action}
        />
        <MobileButtonFace
          testID="store-update-open"
          label={t("appUpdate.offer.update")}
          hasTVPreferredFocus
          onPress={() => void update()}
          style={styles.action}
        />
      </View>
    </>
  );
  if (tv) {
    return (
      <MobileRenderBoundary name="modal:store-update" onDismiss={later}>
        <View style={styles.tvBackdrop}>
          <TVFocusGuideView
            testID="store-update-prompt"
            autoFocus
            trapFocusUp
            trapFocusDown
            trapFocusLeft
            trapFocusRight
            style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
          >
            {cardBody}
          </TVFocusGuideView>
        </View>
      </MobileRenderBoundary>
    );
  }
  return (
    <Modal visible transparent animationType="fade" onRequestClose={later}>
      <MobileRenderBoundary name="modal:store-update" onDismiss={later}>
        <View style={styles.backdrop}>
          <View
            testID="store-update-prompt"
            style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
          >
            {cardBody}
          </View>
        </View>
      </MobileRenderBoundary>
    </Modal>
  );
};

const baseStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center", alignItems: "center", padding: 24 },
  tvBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center", alignItems: "center", padding: 24 },
  card: { width: "100%", maxWidth: 440, borderRadius: 20, borderWidth: 1, padding: 20, gap: 14 },
  title: { fontSize: 18, fontWeight: "800" },
  body: { fontSize: 15, lineHeight: 21 },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 10 },
  // The shared button has no side padding of its own: it is made to fill a column.
  action: { paddingHorizontal: 22 },
});
