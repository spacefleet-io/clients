import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getAccountStorage, getSubscription, type AccountStorageSummary, type SubscriptionSummary } from "@space/shared/api";
import { formatLocalizedStorage, formatLocalizedStorageUsage, storageUsedPercent } from "@space/shared/format";
import { useTranslation } from "../i18n";
import { usePageShown } from "../pageShown";
import { useAppRefresh } from "../pull-to-refresh";
import { useMobileShellTheme, type MobileShellTheme } from "../theme";
import { useTvOnlyStyles } from "../tv/tvScale";
import { MobileFounderBadge } from "./mobile-founder";
import { reportShownError } from "@space/error-report/caught";
import { isNetworkFailure } from "@space/shared/signInError";
import { isSpaceAppId } from "@space/shared/appScope";
import { useStorageByTitle, type StorageByTitleSource } from "@space/shared/useStorageByTitle";
import { MobileStorageByTitleList, MobileStorageByTitleToggle, type StorageFocusable } from "./mobile-storage-by-title";

/** How the app draws a titled group of rows: Badger's `SettingsGroup`, Parrot's Settings section. */
export type MobileAccountPlanGroup = React.ComponentType<{ title: string; children: React.ReactNode }>;

export type MobileAccountPlanPanelProps = {
  token: string;
  Group: MobileAccountPlanGroup;
  /** Shown while the first load runs (Badger's skeleton); nothing by default. */
  placeholder?: React.ReactNode;
  /** STOR-USE-01: this app's titles; its row then opens to what each one takes. */
  byTitle?: StorageByTitleSource;
  /** A TV's `TvFocusable`: the remote reaches the row, the list and its buttons. */
  Focusable?: StorageFocusable;
};

/** The box or list on screen offers the retry either way. A read that never reached the server is the device's network
 * (back from sleep before it reconnects), not a fault: no error report (REL-LOG-06). */
const reportLoadError = (err: unknown) => {
  if (!isNetworkFailure(err)) reportShownError(err, "account");
};

/** Evaluated at render (not module load) so the unit, the decimal mark and the date format follow the UI language. */
const BOUNDS = { minUnit: "MB", maxUnit: "GB" } as const;
// A book is often under a megabyte: a size above zero never reads "0 MB".
const formatBytes = (bytes: number, language: string) =>
  formatLocalizedStorage(bytes, language, { ...BOUNDS, minUnit: bytes > 0 ? "B" : BOUNDS.minUnit });
const formatDate = (iso: string | null | undefined, language: string) => (iso ? new Date(iso).toLocaleDateString(language) : null);

const warningColor = (colors: MobileShellTheme["colors"], level: AccountStorageSummary["warningLevel"]) => {
  if (level === "blocked") return colors.danger;
  if (level === "warning") return colors.warning;
  return colors.accent;
};

const Line = ({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) => {
  const { colors } = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  return (
    <View style={styles.line}>
      <Text style={[styles.lineLabel, { color: colors.textMuted }]}>{label}</Text>
      <Text style={[styles.lineValue, { color: valueColor ?? colors.text }]}>{value}</Text>
    </View>
  );
};

/**
 * The account's plan, its access state and its storage: it never takes payment or points to it (ACCT-PAY-02). An admin
 * has no plan and unlimited storage (ACCT-PLAN-14); storage is one total, one line per app and, in the app that owns
 * them, one line per title (STOR-USE-01). Badger's Subscription screen and Parrot's Settings show this same panel
 * (REL-FAM-03).
 */
export const MobileAccountPlanPanel = ({ token, Group, placeholder = null, byTitle, Focusable }: MobileAccountPlanPanelProps) => {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { colors } = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  const [subscription, setSubscription] = useState<SubscriptionSummary | null>(null);
  const [storage, setStorage] = useState<AccountStorageSummary | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const titles = useStorageByTitle(byTitle, reportLoadError);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const [sub, store] = await Promise.all([getSubscription(token), getAccountStorage(token)]);
      setSubscription(sub);
      setStorage(store);
    } catch (err) {
      reportLoadError(err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [token]);

  // A Settings tab stays mounted: the figures are read again each time it comes on screen and after a pull to refresh.
  const shown = usePageShown();
  const refreshing = useAppRefresh()?.refreshing ?? false;
  const started = useRef(false);
  useEffect(() => {
    if (refreshing || (started.current && !shown)) return;
    started.current = true;
    void load();
  }, [load, shown, refreshing]);

  // ACCT-PLAN-14: an admin account has no plan, no billing state and unlimited storage.
  const unlimited = subscription?.storageLimitGb === null || storage?.limitBytes === null;
  const state = subscription?.access?.state;
  const status =
    state === "paid"
      ? t("subscription.status.active")
      : state === "unpaid"
        ? t("subscription.status.expired")
        : t("subscription.status.free");
  const size = (bytes: number) => formatBytes(bytes, language);
  const appLines = (summary: AccountStorageSummary) =>
    summary.apps.map((app) =>
      byTitle?.appId === app.appId ? (
        <React.Fragment key={app.appId}>
          <MobileStorageByTitleToggle
            label={app.label}
            value={size(app.usedBytes)}
            open={titles.phase !== "closed"}
            onToggle={titles.toggle}
            Focusable={Focusable}
          />
          <MobileStorageByTitleList view={titles} size={size} Focusable={Focusable} />
        </React.Fragment>
      ) : (
        <React.Fragment key={app.appId}>
          <Line label={app.label} value={size(app.usedBytes)} />
          {/* Only the app that owns a library can read its titles. */}
          {byTitle && isSpaceAppId(app.appId) && app.usedBytes > 0 ? (
            <Text style={[styles.hint, { color: colors.textDim }]}>
              {t("subscription.storage.titlesInOtherApp", { app: app.label })}
            </Text>
          ) : null}
        </React.Fragment>
      )
    );
  const reserved = (summary: AccountStorageSummary) =>
    summary.reservedBytes > 0 ? (
      <Text style={[styles.hint, { color: colors.textDim }]}>
        {t("subscription.storage.reserved", { size: formatBytes(summary.reservedBytes, language) })}
      </Text>
    ) : null;

  return (
    <>
      {loading && !subscription ? placeholder : null}

      {/* A failed read again leaves the figures already on screen. */}
      {error && !subscription ? (
        <View style={[styles.errorBox, { borderColor: colors.danger, backgroundColor: colors.surface }]}>
          <Text style={[styles.errorText, { color: colors.text }]}>{t("subscription.loadError")}</Text>
          <Pressable
            style={[styles.retry, { backgroundColor: colors.surfaceRaised }]}
            onPress={() => void load()}
            android_ripple={{ color: "rgba(219, 223, 240, 0.16)", foreground: true }}
            accessibilityRole="button"
            accessibilityLabel={t("subscription.retry")}
          >
            <Text style={[styles.retryText, { color: colors.text }]}>{t("subscription.retry")}</Text>
          </Pressable>
        </View>
      ) : null}

      {subscription ? (
        <Group title={t("subscription.plan.group")}>
          <View style={styles.body} testID="account-plan">
            {unlimited ? (
              <Line label={t("subscription.plan.plan")} value={t("subscription.plan.adminUnlimited")} />
            ) : (
              <>
                {/* The plan's name ("Free", "Standard"…), never its id; an id this build does not know shows as is. */}
                <Line
                  label={t("subscription.plan.plan")}
                  value={t(`subscription.planName.${subscription.plan}`, { defaultValue: subscription.plan })}
                />
                {/* WAIT-FOUND-04: a founder's plan says the discount is on it (no price here: ACCT-PAY-02). */}
                <MobileFounderBadge showPriceLabel />
                <Line
                  label={t("subscription.plan.status")}
                  value={status}
                  valueColor={state === "unpaid" ? colors.danger : undefined}
                />
                {subscription.paidUntil ? (
                  <Line
                    label={state === "unpaid" ? t("subscription.plan.endedOn") : t("subscription.plan.renewsOn")}
                    value={formatDate(subscription.paidUntil, language) ?? ""}
                  />
                ) : null}
                {state === "unpaid" && subscription.access?.wipeAt ? (
                  <Text style={[styles.warning, { color: colors.warning }]}>
                    {t("subscription.plan.wipeWarning", { date: formatDate(subscription.access.wipeAt, language) })}
                  </Text>
                ) : null}
                {storage && storage.storageAddonCount > 0 ? (
                  <Line label={t("subscription.plan.storageAddons")} value={`+${storage.storageAddonCount}`} />
                ) : null}
              </>
            )}
          </View>
        </Group>
      ) : null}

      {storage ? (
        <Group title={t("subscription.storage.group")}>
          {storage.limitBytes === null ? (
            <View style={styles.body} testID="account-storage">
              <Line label={t("subscription.storage.used")} value={formatBytes(storage.usedBytes, language)} />
              {reserved(storage)}
              {appLines(storage)}
            </View>
          ) : (
            <View style={styles.body} testID="account-storage">
              <Line
                label={t("subscription.storage.used")}
                // Used against the limit: never reads equal (or reversed) when the bytes differ, e.g. 1 MB short of the limit (STOR-UNIT-01).
                value={t(
                  "subscription.storage.usedOf",
                  formatLocalizedStorageUsage(storage.usedBytes, storage.limitBytes, language, BOUNDS)
                )}
              />
              <View
                style={[styles.track, { backgroundColor: colors.surfaceRaised }]}
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: storageUsedPercent(storage.usedBytes, storage.limitBytes) }}
              >
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${Math.min(100, storage.usageRatio * 100)}%`,
                      backgroundColor: warningColor(colors, storage.warningLevel),
                    },
                  ]}
                />
              </View>
              {storage.warningLevel === "warning" ? (
                <Text style={[styles.warning, { color: colors.warning }]}>{t("subscription.storage.gettingFull")}</Text>
              ) : null}
              {storage.warningLevel === "blocked" ? (
                <Text style={[styles.warning, { color: colors.danger }]}>{t("subscription.storage.full")}</Text>
              ) : null}
              {reserved(storage)}
              {appLines(storage)}
            </View>
          )}
        </Group>
      ) : null}
    </>
  );
};

const baseStyles = StyleSheet.create({
  body: { gap: 10 },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 24, gap: 12 },
  lineLabel: { fontSize: 13 },
  lineValue: { fontSize: 14, fontWeight: "700", flexShrink: 1, textAlign: "right" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: "100%" },
  warning: { fontSize: 12, lineHeight: 16 },
  hint: { fontSize: 12, lineHeight: 16 },
  errorBox: { padding: 16, gap: 12, borderRadius: 16, borderWidth: 1 },
  errorText: { fontSize: 14 },
  retry: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  retryText: { fontSize: 14, fontWeight: "700" },
});
