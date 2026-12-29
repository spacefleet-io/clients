// A phone app's sign-in, FIRST, before and outside the setup (UX-SETUP-06): the approved phone design — the language menu
// top right, the floating mascot, "SIGN IN WITH YOUR ACCOUNT", Email and Password, the green "Sign in →" and
// "FORGOT PASSWORD?" — over the starry sky (UX-SKY-01). It opens on that form (ACCT-SIGNIN-04); the shared highlighted
// "Sign in with another device" card under it swaps the form for the pairing code a signed-in app approves
// (ACCT-PAIR-01), and "Sign in with email and password" comes back. "Don't have an account? Create account" opens the
// shared sign-up (a free account, then the emailed code; no price, no payment: ACCT-AUTH-10, ACCT-PAY-02).
// The Google, Apple and Microsoft rows the server offers sit under the form, after an "or" line (ACCT-SIGNIN-05).
// The TV only signs in: the email form and "Forgot password?", with no provider rows, no create-account link, no "Sign
// in with another device" card and no sister-app offer (ACCT-AUTH-10, ACCT-SIGNIN-05 platform-only); its session carries
// the TV's type and name (ACCT-PAIR-05). A session the server rejected comes back here with a short explanation.
import React, { useCallback, useState, type ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  MobileAuthBrand,
  MobileAuthLink,
  MobileAuthSettingsBar,
  MobileLanguageMenu,
  MobileOrDivider,
  MobilePasswordReset,
  MobilePasswordSignInForm,
  MobilePhoneSignInCard,
  MobileProviderSignInRows,
  MobileSignUp,
  MobileSignUpTermsNotice,
  MobileStartupPage,
  useMobilePasswordSignIn,
} from "../components";
import type { MobileSignInProviderId } from "../components";
import { isMobileUiLanguage, MOBILE_UI_LANGUAGES, useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { useTvOnlyStyles } from "../tv/tvScale";
import { MobileSetupBackFooter } from "../components/mobile-setup-step";
import { useMobileProviderSignIn } from "../provider-sign-in";
import type { ProviderSignInNotice } from "../provider-sign-in";
import { login } from "@space/shared/api";
import type { User } from "@space/shared/api";
import { completePairing } from "../pairing";
import { currentPhoneDeviceName, currentTvDeviceName } from "../pairing-device";
import { TV_PAIRING_DEVICE_TYPE } from "../tv/pairingClient";
import { MobilePairSignIn } from "../pair-sign-in";
import type { ShellAuthSession } from "../services/auth";
import type { PhoneAppIdentity } from "./identity";
import type { PhoneAppPairing } from "./pairing";

const PROVIDER_NAMES: Record<MobileSignInProviderId, string> = { google: "Google", apple: "Apple", microsoft: "Microsoft" };

export type PhoneSignInScreenProps = {
  app: PhoneAppIdentity;
  pairing: PhoneAppPairing;
  /** Shows the language on this phone and remembers it (`./app-i18n`). */
  setLanguage: (code: string) => Promise<void>;
  signIn: (session: ShellAuthSession) => Promise<void>;
  /** The server refused the saved session: the line over the form says why the sign-in shows again. */
  sessionRejected: boolean;
  /** A sister app's account offered above the form (ACCT-PAIR-07); never on a TV. */
  siblingOffer?: ReactNode;
  /** A pairing brought the library key too, so the setup skips the key screen. */
  onPaired?: () => Promise<void>;
  /** While the setup is open, Back to its language step, before the sign-in (UX-SETUP-08). */
  onBack?: () => void;
};

export const PhoneSignInScreen = ({ app, pairing, setLanguage, signIn, sessionRejected, siblingOffer, onPaired, onBack }: PhoneSignInScreenProps) => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const theme = useMobileShellTheme();
  const styles = useTvOnlyStyles(baseStyles);
  const isTV = Platform.isTV;
  const [mode, setMode] = useState<"password" | "phone" | "signup" | "verify">("password");
  const showForm = useCallback(() => setMode("password"), []);
  const [resetOpen, setResetOpen] = useState(false);
  // The line over the form: the password sign-in's, a provider's answer, the password reset's "done" (i18n keys).
  const [notice, setNotice] = useState<ProviderSignInNotice | null>(null);

  // Google, Apple, Microsoft (ACCT-SIGNIN-05): the browser comes back through <scheme>://auth/provider (App.tsx hands the
  // link over, even while the pairing panel shows); a new email gets a free account, as on the website (ACCT-AUTH-10).
  const startSession = useCallback(
    (token: string, user: User) => signIn({ token, user: { id: user.id, email: user.email, emailVerified: !!user.emailVerified } }),
    [signIn]
  );
  const showProviderNotice = useCallback((next: ProviderSignInNotice | null) => {
    setNotice(next);
    if (next) setMode("password");
  }, []);
  const providerSignIn = useMobileProviderSignIn({
    scheme: app.linkScheme,
    enabled: !isTV,
    storage: AsyncStorage,
    device: { deviceType: "mobile", deviceName: isTV ? undefined : currentPhoneDeviceName(app.name) },
    uiLanguage: isMobileUiLanguage(lang) ? lang : undefined,
    setSession: startSession,
    onNotice: showProviderNotice,
  });
  // Email and password: the shared form. "Parrot (Pixel 8)" or the TV's model: the name this device's session carries in
  // the account's device list, as its QR sign-in gives (ACCT-PAIR-05). After a provider return that asks for the second
  // step, the code field alone finishes it.
  const form = useMobilePasswordSignIn({
    login: async (email, password, code) => {
      const device = isTV
        ? { deviceType: TV_PAIRING_DEVICE_TYPE, deviceName: currentTvDeviceName() }
        : { deviceType: "mobile", deviceName: currentPhoneDeviceName(app.name) };
      const result = await login(email, password, code, undefined, device);
      await startSession(result.token, result.user);
    },
    providerStep: {
      method: providerSignIn.secondStep?.method ?? null,
      finishing: providerSignIn.finishing,
      submit: providerSignIn.submitSecondStep,
    },
    // ACCT-AUTH-10: the account's email was never verified: the sign-up's code step, as on the desktop. The TV has none.
    onUnverified: isTV ? undefined : () => setMode("verify"),
    notice,
    setNotice,
  });

  const controls = (
    <MobileAuthSettingsBar
      languageMenu={
        <MobileLanguageMenu
          current={lang}
          languages={MOBILE_UI_LANGUAGES}
          onSelect={(code) => {
            void setLanguage(code);
          }}
        />
      }
    />
  );

  // "Sign in with another device": the page both phones share (UX-PHONE-10); its Back returns to this form.
  if (mode === "phone") {
    return (
      <MobilePairSignIn
        app={app.id}
        createClient={pairing.createClient}
        complete={(approved) =>
          completePairing(
            pairing.completionDeps(async (token, user) => {
              // The key is already stored: mark it so the key step is skipped, then sign in.
              await onPaired?.();
              await startSession(token, user);
            }),
            approved
          )
        }
        logTag={pairing.logTag}
        deviceName={currentPhoneDeviceName(app.name)}
        onBack={showForm}
      />
    );
  }

  const providerRows = (labelKey: "login.provider.signInWith" | "login.provider.signUpWith") =>
    !isTV && providerSignIn.providers.length > 0 ? (
      <>
        <MobileOrDivider label={t("login.provider.or")} testID="provider-sign-in-divider" />
        <MobileProviderSignInRows
          providers={providerSignIn.providers}
          busy={providerSignIn.busy}
          label={(provider) => t(labelKey, { provider: PROVIDER_NAMES[provider] })}
          onSelect={(provider) => void providerSignIn.start(provider)}
        />
      </>
    ) : null;

  if (!isTV && (mode === "signup" || mode === "verify")) {
    return (
      <View style={{ flex: 1 }} testID="sign-in">
        <MobileStartupPage controls={controls} footer={onBack ? <MobileSetupBackFooter onBack={onBack} /> : undefined}>
          <MobileAuthBrand iconSource={app.mascot} />
          <MobileSignUp
            key={mode}
            initialEmail={form.email.trim()}
            initialStep={mode === "verify" ? "verify" : "form"}
            language={lang}
            uiLanguage={isMobileUiLanguage(lang) ? lang : undefined}
            device={{ deviceType: "mobile", deviceName: currentPhoneDeviceName(app.name) }}
            onSignedIn={startSession}
            onSignIn={(typed) => {
              if (typed) form.setEmail(typed);
              setNotice(null);
              setMode("password");
            }}
            providerRows={providerRows("login.provider.signUpWith")}
          />
        </MobileStartupPage>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }} testID="sign-in">
      <MobileStartupPage controls={controls} footer={onBack ? <MobileSetupBackFooter onBack={onBack} /> : undefined}>
        <MobileAuthBrand iconSource={app.mascot} subtitle={t("login.withAccount").toUpperCase()} />
        {sessionRejected ? <Text style={[styles.notice, { color: theme.colors.danger }]}>{t("setup.signIn.sessionRejected")}</Text> : null}
        {isTV ? null : siblingOffer}
        <MobilePasswordSignInForm form={form} onForgot={() => setResetOpen(true)} />
        {providerRows("login.provider.signInWith")}
        {/* A new email gets a free account through these rows, so the sign-up line sits under them (ACCT-AUTH-10). */}
        {!isTV && providerSignIn.providers.length > 0 ? <MobileSignUpTermsNotice language={lang} testID="provider-terms-notice" /> : null}
        {/* Phone only (ACCT-AUTH-10): the TV signs in, it never creates an account. */}
        {isTV ? null : (
          <MobileAuthLink
            label={`${t("login.noAccountPrompt")} ${t("login.createAccount")}`.toUpperCase()}
            color={theme.colors.accent}
            style={baseStyles.link}
            onPress={() => {
              setNotice(null);
              setMode("signup");
            }}
            testID="login-create-account"
          />
        )}
        {/* Phone only: the TV's sign-in already opens on its own pairing code (ACCT-SIGNIN-04). */}
        {isTV ? null : <MobilePhoneSignInCard onPress={() => setMode("phone")} />}
      </MobileStartupPage>
      {resetOpen ? (
        <MobilePasswordReset
          initialEmail={form.email}
          onDone={(done) => {
            setResetOpen(false);
            if (done) setNotice({ kind: "info", key: done });
          }}
        />
      ) : null}
    </View>
  );
};

const baseStyles = StyleSheet.create({
  notice: { fontSize: 13, textAlign: "center" },
  link: { fontSize: 12, fontWeight: "700", letterSpacing: 1.5, textAlign: "center" },
});
