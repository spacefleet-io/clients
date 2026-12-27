import { useCallback, useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { ApiError, completeProviderSignIn, listSignInProviders, startProviderSignIn } from "@space/shared/api";
import type { LoginDevice, SignInProvider, User } from "@space/shared/api";
import type { AccountLanguage } from "@space/shared/i18n";
import { newProviderClientSecret, parseProviderReturnLink, providerReturnAddress, providerSignInErrorKey } from "@space/shared/providerSignIn";
import type { ProviderReturn } from "@space/shared/providerSignIn";
import { classifySignInError, isRateLimited, signInErrorMessageKey, signInErrorValues, TOO_MANY_ATTEMPTS_KEY } from "@space/shared/signInError";
import type { SignInErrorValues } from "@space/shared/signInError";
import { scopeLogger } from "./logger";

/**
 * The Google, Apple and Microsoft sign-in on a phone (ACCT-SIGNIN-05), shared by the Badger and Parrot phones. A row
 * starts the sign-in at the API with the SHA-256 of a fresh secret and opens the provider in the system browser; the
 * API sends the browser back to `<scheme>://auth/provider` with `signinCode` or `signinError`. The app's root hands
 * every link to {@link handOffProviderReturn}; the sign-in screen's {@link useMobileProviderSignIn} trades the code and
 * the secret for a session. An email with no account gets a new free account, as on the website (ACCT-AUTH-10).
 */

const log = scopeLogger("provider-sign-in");

/**
 * Where the phone keeps the secret whose hash started the sign-in: persisted, so an app the system killed while the
 * person was at the provider still finishes. Worth nothing without the code, and dropped once used or refused.
 */
export const PROVIDER_VERIFIER_KEY = "sf_provider_sign_in_verifier";

/**
 * The waits before a completion that did not reach the server is sent again (ACCT-SIGNIN-09): a phone coming back from
 * the browser can fail its first requests. The API takes the same code for 5 minutes.
 */
const RETRY_DELAYS_MS = [500, 1_000, 2_000, 3_000];

export type ProviderVerifierStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

// Per scheme: the sign-in screen listening now, and an outcome that came while none was (a cold start through the
// link, before the screen mounted). Each outcome is delivered once.
const listeners = new Map<string, (outcome: ProviderReturn) => void>();
const unclaimed = new Map<string, ProviderReturn>();

/**
 * Hands a link the app received (cold start or while running) to the sign-in screen when it is a provider return
 * (`<scheme>://auth/provider?...`). Returns false for any other link, which the caller handles as before.
 */
export const handOffProviderReturn = (scheme: string, url: string | null | undefined): boolean => {
  const outcome = parseProviderReturnLink(scheme, url);
  if (outcome === null) return false;
  const listener = listeners.get(scheme);
  log.info("return.handedOff", { outcome: "code" in outcome ? "code" : outcome.error, listening: listener !== undefined });
  if (listener) listener(outcome);
  else unclaimed.set(scheme, outcome);
  return true;
};

/** A line for the sign-in screen's notice: an i18n key, translated at render so it follows a language switch. */
export type ProviderSignInNotice = {
  kind: "error" | "info";
  key: string;
  values?: SignInErrorValues;
  /** Draws "Retry" under the line: finishes the same provider sign-in, no new trip to the provider (ACCT-SIGNIN-09). */
  onRetry?: () => void;
};

type UseMobileProviderSignInInput = {
  /** The app's link scheme: `spacebadger`, `parrot`. */
  scheme: string;
  /** False draws no rows and takes no return (TV). */
  enabled: boolean;
  storage: ProviderVerifierStorage;
  /** The name and type this device shows in the account's device list (ACCT-DEV-01). */
  device: LoginDevice;
  /** The provider's pages in this language when the screen shows one the API knows. */
  uiLanguage?: AccountLanguage;
  /** Starts the session the completion returned, as a password sign-in does. */
  setSession: (token: string, user: User) => Promise<void>;
  onNotice: (notice: ProviderSignInNotice | null) => void;
};

export const useMobileProviderSignIn = ({ scheme, enabled, storage, device, uiLanguage, setSession, onNotice }: UseMobileProviderSignInInput) => {
  const [providers, setProviders] = useState<SignInProvider[]>([]);
  const [busy, setBusy] = useState<SignInProvider | null>(null);
  const [finishing, setFinishing] = useState(false);
  // The returned code while the account's second step is asked for: the same code is traded again with it.
  const [secondStep, setSecondStep] = useState<{ code: string; method: "totp" | "email" } | null>(null);
  const latest = useRef({ storage, device, setSession, onNotice });
  latest.current = { storage, device, setSession, onNotice };
  // The completion that may still change this screen. A new one, a new start or leaving the screen replaces it, and the
  // old one then stops without touching the stored secret, the notice or the session.
  const current = useRef<{ code: string; active: boolean } | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    listSignInProviders()
      .then(({ providers: on }) => {
        log.info("providers.listed", { providers: on });
        if (live) setProviders(on);
      })
      .catch((err: unknown) => {
        // No list, no rows: the email form still works.
        log.warn("providers.failed", { error: err instanceof Error ? err.name : typeof err });
      });
    return () => {
      live = false;
    };
  }, [enabled]);

  const drop = useCallback(async () => {
    setSecondStep(null);
    await latest.current.storage.removeItem(PROVIDER_VERIFIER_KEY);
  }, []);

  const finish = useCallback(
    async (code: string, twoFactorCode?: string) => {
      const { storage: store, device: thisDevice, onNotice: notify } = latest.current;
      const run = { code, active: true };
      current.current = run;
      setFinishing(true);

      const complete = async (verifier: string) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await completeProviderSignIn(code, verifier, twoFactorCode, undefined, thisDevice);
          } catch (err) {
            const delayMs = RETRY_DELAYS_MS[attempt];
            if (current.current !== run || delayMs === undefined || classifySignInError(err) !== "unreachable") throw err;
            log.warn("complete.retrying", { attempt: attempt + 1, delayMs, error: err instanceof Error ? err.name : typeof err });
            // Executor form: Hermes does not guarantee `Promise.withResolvers`.
            await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
            if (current.current !== run) throw err;
          }
        }
      };

      try {
        const verifier = await store.getItem(PROVIDER_VERIFIER_KEY);
        if (current.current !== run) return;
        if (!verifier) {
          // Started on another device or before a reinstall: its secret is not here.
          log.warn("return.noSecret");
          setSecondStep(null);
          notify({ kind: "error", key: providerSignInErrorKey("invalid_code") });
          return;
        }
        const result = await complete(verifier);
        if (current.current !== run) {
          log.info("complete.superseded");
          return;
        }
        await drop();
        log.info("complete.signedIn");
        notify(null);
        try {
          await latest.current.setSession(result.token, result.user);
        } catch (err) {
          // The code is spent: only a new sign-in helps, so no Retry.
          log.error("session.failed", { error: err instanceof Error ? err.name : typeof err });
          notify({ kind: "error", key: providerSignInErrorKey("provider_failed") });
        }
      } catch (err) {
        const apiError = err instanceof ApiError ? err : null;
        const apiCode = typeof apiError?.payload.error === "string" ? apiError.payload.error : null;
        const failure = classifySignInError(err);
        const superseded = current.current !== run;
        log.warn("complete.failed", {
          error: apiCode ?? (err instanceof Error ? err.name : typeof err),
          status: apiError?.status ?? null,
          failure,
          superseded,
        });
        if (superseded) return;
        if (isRateLimited(err)) {
          notify({ kind: "error", key: TOO_MANY_ATTEMPTS_KEY, values: signInErrorValues(err) });
        } else if (apiCode === "two_factor_required") {
          const method = apiError?.payload.method === "totp" ? "totp" : "email";
          setSecondStep({ code, method });
          notify({ kind: "info", key: method === "totp" ? "login.infoTotp" : "login.infoEmail" });
        } else if (apiCode === "two_factor_invalid") {
          notify({ kind: "error", key: signInErrorMessageKey("twoFactorInvalid"), values: signInErrorValues(err) });
        } else if (failure === "unreachable" || failure === "timeout" || failure === "serverError" || apiCode === "invalid_response") {
          // The API did not refuse the code: keep it and the secret, and let the person send them again.
          notify({
            kind: "error",
            key: signInErrorMessageKey(failure),
            onRetry: () => {
              if (current.current !== run || run.active) return;
              log.info("complete.retryPressed");
              notify(null);
              void finish(code, twoFactorCode);
            },
          });
        } else {
          await drop();
          notify({
            kind: "error",
            key: providerSignInErrorKey(apiCode === "invalid_code" || apiCode === "account_deletion_pending" ? apiCode : "provider_failed"),
          });
        }
      } finally {
        run.active = false;
        if (current.current === run) setFinishing(false);
      }
    },
    [drop]
  );

  // The browser came back through `<scheme>://auth/provider`: trade the code, or say why there is none.
  const onReturn = useRef<(outcome: ProviderReturn) => void>(() => undefined);
  onReturn.current = (outcome) => {
    if ("error" in outcome) {
      log.info("return.error", { error: outcome.error });
      current.current = null;
      setFinishing(false);
      void drop();
      latest.current.onNotice({ kind: "error", key: providerSignInErrorKey(outcome.error) });
      return;
    }
    if (current.current?.active && current.current.code === outcome.code) {
      log.info("return.duplicate");
      return;
    }
    void finish(outcome.code);
  };
  useEffect(() => {
    if (!enabled) return undefined;
    const listener = (outcome: ProviderReturn) => onReturn.current(outcome);
    listeners.set(scheme, listener);
    const waiting = unclaimed.get(scheme);
    if (waiting) {
      unclaimed.delete(scheme);
      listener(waiting);
    }
    return () => {
      current.current = null;
      if (listeners.get(scheme) === listener) listeners.delete(scheme);
    };
  }, [enabled, scheme]);

  const start = useCallback(
    async (provider: SignInProvider) => {
      const { storage: store, onNotice: notify } = latest.current;
      current.current = null;
      setFinishing(false);
      setBusy(provider);
      setSecondStep(null);
      notify(null);
      try {
        const { verifier, challenge } = newProviderClientSecret();
        await store.setItem(PROVIDER_VERIFIER_KEY, verifier);
        const { url } = await startProviderSignIn(provider, {
          returnTo: providerReturnAddress(scheme),
          surface: "phone",
          clientChallenge: challenge,
          ...(uiLanguage ? { uiLanguage } : {}),
        });
        await Linking.openURL(url);
        log.info("start.opened", { provider });
        notify({ kind: "info", key: "login.provider.continueInBrowser" });
      } catch (err) {
        log.warn("start.failed", { provider, error: err instanceof Error ? err.name : typeof err });
        await store.removeItem(PROVIDER_VERIFIER_KEY);
        notify(
          isRateLimited(err)
            ? { kind: "error", key: TOO_MANY_ATTEMPTS_KEY, values: signInErrorValues(err) }
            : { kind: "error", key: "login.provider.errorStart" }
        );
      } finally {
        setBusy(null);
      }
    },
    [scheme, uiLanguage]
  );

  const submitSecondStep = useCallback(
    async (twoFactorCode: string) => {
      if (secondStep) await finish(secondStep.code, twoFactorCode);
    },
    [finish, secondStep]
  );

  return {
    providers: enabled ? providers : [],
    busy,
    finishing,
    /** Set while the account's second step is asked for; the screen shows its code field and calls `submitSecondStep`. */
    secondStep: secondStep ? { method: secondStep.method } : null,
    start,
    submitSecondStep,
  };
};
