// The account's library key on a phone app (PRIV-KEY-01, UX-KEY-01): one key for every app (Chris 2026-11-12 (chat): "they
// share the key and everything related to it"). When any app already holds the account's key probe, the key is typed
// and checked against it (UX-SETUP-06); when none does (a new account, or after the account-wide erase), the phone makes
// the key itself and shows its 12 words to write down, as the desktop apps do. The screen is the shared library key step
// (`MobileLibraryKeyStep`), in the setup's key step and on its own after a sign-out once setup is done.
import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { reportShownError } from "@space/error-report/caught";
import { getLibraryMetaForKeyStep, resetLibrary } from "@space/shared/api";
import { isClientUiLanguage } from "@space/shared/i18n";
import { keySavedWarningText } from "@space/shared/keySavedWarning";
import {
  KEY_STEP_META_LOG_EVENT,
  keyStepMetaErrorClass,
  type KeyStepMetaErrorClass,
  type KeyStepMetaRead,
} from "@space/shared/keyStepMetaRead";
import { generateLibraryKeyWords, type LibraryKeyInput } from "@space/shared/libraryKeyWords";
import { isUnpaidLibrarySetupRefusal, unpaidLibrarySetupText } from "@space/shared/unpaidLibrarySetup";
import { MobileKeyLoadFailedStep } from "../components/mobile-key-load-failed-step";
import { MobileKeySavedWarning } from "../components/mobile-key-saved-warning";
import { MobileLibraryKeyStep, type MobileLibraryKeyStepProps } from "../components/mobile-library-key-step";
import { MobileMascotLoader } from "../components/mobile-mascot-loader";
import { MobileUnpaidSetupStep } from "../components/mobile-unpaid-setup-step";
import { useTranslation } from "../i18n";
import { decryptBase64ToBytes } from "../libraryEnvelope";
import { checkLibraryKey } from "../libraryKey";
import { scopeLogger } from "../logger";
import type { PhoneAppIdentity } from "./identity";

const log = scopeLogger("library-key");

// UX-KEY-02: every key-step meta read is logged with anonymous fields (step, outcome, duration, attempts, class).
const logMetaRead = (read: KeyStepMetaRead) =>
  read.outcome === "ok" ? log.info(KEY_STEP_META_LOG_EVENT, { ...read }) : log.warn(KEY_STEP_META_LOG_EVENT, { ...read });

export type PhoneLibraryKeyStepProps = {
  app: Pick<PhoneAppIdentity, "id" | "mascot">;
  token: string | null;
  saveLibraryKey: (key: string) => Promise<void>;
  /** Publishes the app's empty library with the new key, which makes it the account's (UX-KEY-01). */
  claimAccountKey: (token: string, key: string) => Promise<unknown>;
  /**
   * Back: the step before the key is the sign-in (UX-SETUP-03). No key is held on this step, so it signs out at once
   * (ACCT-DEV-03 asks only a key holder).
   */
  signOut: () => Promise<void>;
  /** "Get the key from another device" (`./key-pairing-panel`). */
  renderOtherDevice: (onKeySaved: () => void) => ReactNode;
  onKeySaved?: () => void;
} & Pick<MobileLibraryKeyStepProps, "step" | "total" | "header" | "onLanguage">;

/** `checking` until the account's meta says whether a key exists; `enter` types it; `create` shows a new one. */
type KeyStepMode = "checking" | "enter" | "create";

/**
 * The key step's state: whether the account already has a key (any app's probe, read account-wide by the API), the
 * boxes' read and its check against the probe, the new key made when there is none, and the account-wide erase.
 */
const useLibraryKeyEntry = ({
  app,
  token,
  saveLibraryKey,
  claimAccountKey,
}: Pick<PhoneLibraryKeyStepProps, "app" | "token" | "saveLibraryKey" | "claimAccountKey">) => {
  const { t, i18n } = useTranslation();
  const uiLanguage = i18n?.language;
  const language = isClientUiLanguage(uiLanguage) ? uiLanguage : "en";
  const readMeta = (sessionToken: string) => getLibraryMetaForKeyStep(sessionToken, app.id, { onRead: logMetaRead });
  const [mode, setMode] = useState<KeyStepMode>("checking");
  const [input, setInput] = useState<LibraryKeyInput>({ status: "empty" });
  const [newKey, setNewKey] = useState<{ words: string[]; keyBase64: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A "Yes, I understand" is running: a second tap before `busy` disables the button does nothing (#3350 S15). */
  const keeping = useRef(false);
  /**
   * ACCT-UNPAID-06: the account's first library (the new key's claim) was refused because the plan has ended. The step
   * says so in its place and keeps the new key; Try again claims with it again. `unpaidNote`: still not renewed.
   */
  const [unpaid, setUnpaid] = useState(false);
  const [unpaidNote, setUnpaidNote] = useState<string | null>(null);
  // UX-KEY-02: the first meta read failed (no answer in time, no connection, a server error): the Retry screen, never
  // a new key nor the boxes; Retry (`retryLoad`) reads again.
  const [loadFailed, setLoadFailed] = useState<KeyStepMetaErrorClass | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const setValue = (_text: string, result: LibraryKeyInput) => {
    setInput(result);
    setError(null);
  };

  /** No app holds a probe: the account has no key yet, so this phone makes it (12 words in the app's language). */
  const makeKey = useCallback(() => {
    const generated = generateLibraryKeyWords(language);
    setNewKey({ words: generated.words, keyBase64: generated.keyBase64 });
    setError(null);
    setMode("create");
    log.info("library_key.generated");
  }, [language]);

  /** A probe from any app → type the key; none → make one. */
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoadFailed(null);
    setMode("checking");
    void readMeta(token).then(
      (meta) => {
        if (cancelled) return;
        log.info("library_key.start", { hasKeyProbe: Boolean(meta.keyProbe) });
        if (meta.keyProbe) setMode("enter");
        else makeKey();
      },
      (err: unknown) => {
        if (cancelled) return;
        // Unknown: never make a key that could replace the account's real one; say why, and read again on Retry.
        setLoadFailed(keyStepMetaErrorClass(err));
      },
    );
    return () => {
      cancelled = true;
    };
    // On the session and Retry only: `makeKey` follows the language, and a language change must not replace a key
    // already shown.
  }, [token, loadAttempt]);

  /** Enter mode. True once the key is saved. */
  // tla: VaultKeys/Enter
  const submit = async (): Promise<boolean> => {
    if (!token || input.status !== "ok") return false;
    setError(null);
    setBusy(true);
    try {
      const meta = await readMeta(token);
      const result = await checkLibraryKey(input.keyBase64, meta.keyProbe, decryptBase64ToBytes);
      if (result === "ok") {
        await saveLibraryKey(input.keyBase64);
        return true;
      }
      if (result === "no_probe") {
        // The key was erased meanwhile (from another app): the account has none, so this phone makes it.
        makeKey();
        return false;
      }
      // The words always make a well-formed key, so a key that is not one is a key that does not open the library.
      setError(t("libraryKeyStep.wrongKey"));
    } catch (err) {
      log.warn("library_key.check_failed", { message: err instanceof Error ? err.message : String(err) });
      reportShownError(err, "library_key");
      setError(t(`${app.id}.key.errors.unavailable`));
    } finally {
      setBusy(false);
    }
    return false;
  };

  /**
   * Create mode, after "Yes, I understand". The account's meta is read again: a key made meanwhile on another device
   * wins (this one would lock it out), so the step asks for that key instead. Otherwise the new key becomes the
   * account's before it is kept: an empty library published with it writes the account's key probe (UX-KEY-01), so
   * the other devices and this phone's own start check know it. True once the new key is saved.
   */
  // tla: VaultKeys/Continue
  const keepNewKey = async (): Promise<boolean> => {
    if (keeping.current) {
      log.info("library_key.keep_already_running");
      return false;
    }
    keeping.current = true;
    try {
      return await keepNewKeyOnce();
    } finally {
      keeping.current = false;
    }
  };
  const keepNewKeyOnce = async (): Promise<boolean> => {
    if (!token || !newKey) return false;
    setError(null);
    setBusy(true);
    const madeElsewhere = () => {
      log.info("library_key.made_elsewhere");
      setNewKey(null);
      setUnpaid(false);
      setMode("enter");
    };
    try {
      const meta = await readMeta(token);
      if (meta.keyProbe) {
        madeElsewhere();
        return false;
      }
      // A library from before key probes has no probe to write over version 0; its snapshot stays the key check.
      if (!meta.exists) {
        try {
          await claimAccountKey(token, newKey.keyBase64);
        } catch (claimErr) {
          log.warn("library_key.claim_failed", { message: claimErr instanceof Error ? claimErr.message : String(claimErr) });
          if (isUnpaidLibrarySetupRefusal(claimErr)) {
            log.warn("library_key.claim_unpaid", { retry: unpaid });
            setUnpaidNote(unpaid ? unpaidLibrarySetupText(language, app.id, "phone").notRenewed : null);
            setUnpaid(true);
            return false;
          }
          // Another device may have made the account's key first (the PUT over version 0 then fails): ask for it.
          const after = await readMeta(token).catch(() => null);
          if (after?.keyProbe) {
            madeElsewhere();
            return false;
          }
          throw claimErr;
        }
      }
      await saveLibraryKey(newKey.keyBase64);
      setUnpaid(false);
      setUnpaidNote(null);
      log.info("library_key.created", { claimed: !meta.exists });
      return true;
    } catch (err) {
      log.warn("library_key.create_failed", { message: err instanceof Error ? err.message : String(err) });
      reportShownError(err, "library_key");
      setError(t(`${app.id}.key.errors.unavailable`));
    } finally {
      setBusy(false);
    }
    return false;
  };

  // Account-wide (Chris 2026-11-12 (chat): "they share the key and everything related to it"). API errors reject
  // unchanged: the erase dialog says why and stays open. Done, the account has no key: this phone makes the new one.
  const erase = async (password: string, twoFactorCode?: string): Promise<void> => {
    if (!token) return;
    await resetLibrary(token, password, twoFactorCode);
    log.info("library_key.erased");
    makeKey();
  };

  return {
    mode,
    loadFailed,
    retryLoad: () => setLoadAttempt((attempt) => attempt + 1),
    words: newKey?.words ?? [],
    language,
    setValue,
    ready: input.status === "ok",
    busy,
    error,
    unpaid,
    unpaidNote,
    submit,
    keepNewKey,
    regenerate: makeKey,
    erase,
  };
};

/** The key step with its check, new key, other-device panel and erase. */
export const PhoneLibraryKeyStep = ({
  app,
  token,
  saveLibraryKey,
  claimAccountKey,
  signOut,
  renderOtherDevice,
  onKeySaved,
  ...rest
}: PhoneLibraryKeyStepProps) => {
  const { t } = useTranslation();
  const entry = useLibraryKeyEntry({ app, token, saveLibraryKey, claimAccountKey });
  const [warningOpen, setWarningOpen] = useState(false);
  if (entry.loadFailed) {
    return (
      <MobileKeyLoadFailedStep
        language={entry.language}
        errorClass={entry.loadFailed}
        step={rest.step}
        total={rest.total}
        header={rest.header}
        onBack={() => void signOut()}
        onRetry={entry.retryLoad}
      />
    );
  }
  if (entry.mode === "checking") return <MobileMascotLoader app={app.id} source={app.mascot} size={120} />;
  if (entry.unpaid) {
    return (
      <MobileUnpaidSetupStep
        language={entry.language}
        app={app.id}
        step={rest.step}
        total={rest.total}
        header={rest.header}
        onBack={() => void signOut()}
        onTryAgain={() => void entry.keepNewKey().then((saved) => (saved ? onKeySaved?.() : undefined))}
        tryingAgain={entry.busy}
        message={entry.unpaidNote}
      />
    );
  }
  const show = entry.mode === "create";
  // ACCT-DEV-04: the new key's line and the warning before leaving it, in the app's word for the library.
  const warning = keySavedWarningText(entry.language, app.id);
  return (
    <MobileLibraryKeyStep
      {...rest}
      mode={show ? "show" : "enter"}
      title={show ? t(`${app.id}.key.showTitle`) : t(`${app.id}.key.title`)}
      body={show ? warning.stepLine : t(`${app.id}.key.body`)}
      onBack={() => void signOut()}
      words={show ? entry.words : undefined}
      onRegenerate={show ? entry.regenerate : undefined}
      onKeyChange={entry.setValue}
      // Only an existing key can come from another device; a new one is made here.
      renderOtherDevice={show ? undefined : () => renderOtherDevice(() => onKeySaved?.())}
      // Show mode: "I've written it down" opens the warning; only its "Yes, I understand" keeps the key.
      continueLabel={show ? warning.saved : undefined}
      canContinue={show || entry.ready}
      onContinue={
        show
          ? () => setWarningOpen(true)
          : () => void entry.submit().then((saved) => (saved ? onKeySaved?.() : undefined))
      }
      busy={entry.busy}
      error={entry.error}
      onErase={show ? undefined : entry.erase}
      overlay={
        <MobileKeySavedWarning
          visible={warningOpen}
          text={warning}
          onBack={() => setWarningOpen(false)}
          onConfirm={() => {
            setWarningOpen(false);
            void entry.keepNewKey().then((saved) => (saved ? onKeySaved?.() : undefined));
          }}
        />
      }
    />
  );
};
