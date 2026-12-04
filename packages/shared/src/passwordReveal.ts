import { isClientUiLanguage, type ClientUiLanguage } from "./i18n";

/** UX-PASS-01: the spoken labels of the eye button beside a password field (computers and website). */
export type PasswordRevealText = { show: string; hide: string };

const TEXT: Record<ClientUiLanguage, PasswordRevealText> = {
  en: { show: "Show password", hide: "Hide password" },
  fr: { show: "Afficher le mot de passe", hide: "Masquer le mot de passe" },
  nl: { show: "Wachtwoord tonen", hide: "Wachtwoord verbergen" },
  de: { show: "Passwort anzeigen", hide: "Passwort verbergen" },
  es: { show: "Mostrar contraseña", hide: "Ocultar contraseña" },
};

/** The labels in `language` ("fr", "fr-BE"…); any other language reads English. */
export const passwordRevealText = (language?: string | null): PasswordRevealText => {
  const base = language?.split("-")[0]?.toLowerCase();
  return TEXT[isClientUiLanguage(base) ? base : "en"];
};
