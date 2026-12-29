import { ERROR_REPORTS_TEXT } from "./errorReportsText";
import type { ClientUiLanguage } from "./i18n";

/**
 * The words of the settings page every app shows alike (REL-FAM-03): its title, search and sections, who is signed
 * in, the language, error reports, feedback and signing out. Parrot and Dodo spread them into their own strings.
 */
export type SettingsTextKey =
  | "account.signedInAs"
  | "settings.title"
  | "settings.languageBody"
  | "settings.feedbackBody"
  | "settings.errorReports"
  | "settings.errorReportsBody"
  | "settings.errorReportsLink"
  | "settings.subtitle"
  | "settings.navAria"
  | "settings.search"
  | "settings.noResults"
  | "settings.group.account"
  | "settings.group.app"
  | "settings.section.account"
  | "settings.section.general"
  | "settings.section.support"
  | "settings.desc.account"
  | "settings.desc.general"
  | "settings.desc.support"
  | "library.signOut"
  | "library.language"
  | "library.feedback";

const TEXTS: Record<ClientUiLanguage, Record<SettingsTextKey, string>> = {
  en: {
    "account.signedInAs": "Signed in as {email}",
    "settings.title": "Settings",
    "settings.languageBody": "The language of the app.",
    "settings.feedbackBody": "Tell us what works and what doesn't.",
    "settings.errorReports": "Send error reports",
    "settings.errorReportsBody": ERROR_REPORTS_TEXT.en.body,
    "settings.errorReportsLink": ERROR_REPORTS_TEXT.en.link,
    "settings.subtitle": "Your account and how {app} works on this computer.",
    "settings.navAria": "Settings categories",
    "settings.search": "Search settings",
    "settings.noResults": "No setting matches.",
    "settings.group.account": "Account",
    "settings.group.app": "App",
    "settings.section.account": "Account",
    "settings.section.general": "General",
    "settings.section.support": "Help & feedback",
    "settings.desc.account": "Who is signed in, your plan and your other devices.",
    "settings.desc.general": "The language and your library on this computer.",
    "settings.desc.support": "Tell us what works and what doesn't.",
    "library.signOut": "Sign out",
    "library.language": "Language",
    "library.feedback": "Send feedback",
  },
  fr: {
    "account.signedInAs": "Connecté en tant que {email}",
    "settings.title": "Réglages",
    "settings.languageBody": "La langue de l'application.",
    "settings.feedbackBody": "Dites-nous ce qui marche et ce qui ne marche pas.",
    "settings.errorReports": "Envoyer les rapports d’erreur",
    "settings.errorReportsBody": ERROR_REPORTS_TEXT.fr.body,
    "settings.errorReportsLink": ERROR_REPORTS_TEXT.fr.link,
    "settings.subtitle": "Votre compte et le fonctionnement de {app} sur cet ordinateur.",
    "settings.navAria": "Catégories des réglages",
    "settings.search": "Rechercher un réglage",
    "settings.noResults": "Aucun réglage ne correspond.",
    "settings.group.account": "Compte",
    "settings.group.app": "Application",
    "settings.section.account": "Compte",
    "settings.section.general": "Général",
    "settings.section.support": "Aide et avis",
    "settings.desc.account": "Qui est connecté, votre offre et vos autres appareils.",
    "settings.desc.general": "La langue et votre bibliothèque sur cet ordinateur.",
    "settings.desc.support": "Dites-nous ce qui marche et ce qui ne marche pas.",
    "library.signOut": "Se déconnecter",
    "library.language": "Langue",
    "library.feedback": "Donner votre avis",
  },
  nl: {
    "account.signedInAs": "Ingelogd als {email}",
    "settings.title": "Instellingen",
    "settings.languageBody": "De taal van de app.",
    "settings.feedbackBody": "Vertel ons wat werkt en wat niet.",
    "settings.errorReports": "Foutrapporten versturen",
    "settings.errorReportsBody": ERROR_REPORTS_TEXT.nl.body,
    "settings.errorReportsLink": ERROR_REPORTS_TEXT.nl.link,
    "settings.subtitle": "Je account en hoe {app} op deze computer werkt.",
    "settings.navAria": "Instellingscategorieën",
    "settings.search": "Instellingen zoeken",
    "settings.noResults": "Geen instelling gevonden.",
    "settings.group.account": "Account",
    "settings.group.app": "App",
    "settings.section.account": "Account",
    "settings.section.general": "Algemeen",
    "settings.section.support": "Hulp en feedback",
    "settings.desc.account": "Wie er is aangemeld, je abonnement en je andere apparaten.",
    "settings.desc.general": "De taal en je bibliotheek op deze computer.",
    "settings.desc.support": "Vertel ons wat werkt en wat niet.",
    "library.signOut": "Uitloggen",
    "library.language": "Taal",
    "library.feedback": "Feedback sturen",
  },
  de: {
    "account.signedInAs": "Angemeldet als {email}",
    "settings.title": "Einstellungen",
    "settings.languageBody": "Die Sprache der App.",
    "settings.feedbackBody": "Sag uns, was funktioniert und was nicht.",
    "settings.errorReports": "Fehlerberichte senden",
    "settings.errorReportsBody": ERROR_REPORTS_TEXT.de.body,
    "settings.errorReportsLink": ERROR_REPORTS_TEXT.de.link,
    "settings.subtitle": "Dein Konto und wie {app} auf diesem Computer arbeitet.",
    "settings.navAria": "Einstellungskategorien",
    "settings.search": "Einstellungen durchsuchen",
    "settings.noResults": "Keine Einstellung gefunden.",
    "settings.group.account": "Konto",
    "settings.group.app": "App",
    "settings.section.account": "Konto",
    "settings.section.general": "Allgemein",
    "settings.section.support": "Hilfe und Feedback",
    "settings.desc.account": "Wer angemeldet ist, dein Tarif und deine anderen Geräte.",
    "settings.desc.general": "Die Sprache und deine Bibliothek auf diesem Computer.",
    "settings.desc.support": "Sag uns, was funktioniert und was nicht.",
    "library.signOut": "Abmelden",
    "library.language": "Sprache",
    "library.feedback": "Feedback senden",
  },
  es: {
    "account.signedInAs": "Sesión iniciada como {email}",
    "settings.title": "Ajustes",
    "settings.languageBody": "El idioma de la app.",
    "settings.feedbackBody": "Cuéntanos qué funciona y qué no.",
    "settings.errorReports": "Enviar informes de errores",
    "settings.errorReportsBody": ERROR_REPORTS_TEXT.es.body,
    "settings.errorReportsLink": ERROR_REPORTS_TEXT.es.link,
    "settings.subtitle": "Tu cuenta y cómo funciona {app} en esta computadora.",
    "settings.navAria": "Categorías de ajustes",
    "settings.search": "Buscar en los ajustes",
    "settings.noResults": "Ningún ajuste coincide.",
    "settings.group.account": "Cuenta",
    "settings.group.app": "App",
    "settings.section.account": "Cuenta",
    "settings.section.general": "General",
    "settings.section.support": "Ayuda y comentarios",
    "settings.desc.account": "Quién ha iniciado sesión, tu plan y tus otros dispositivos.",
    "settings.desc.general": "El idioma y tu biblioteca en esta computadora.",
    "settings.desc.support": "Cuéntanos qué funciona y qué no.",
    "library.signOut": "Cerrar sesión",
    "library.language": "Idioma",
    "library.feedback": "Enviar comentarios",
  },
};

/** The settings words in `language`, with `appName` where a sentence names the app. */
export const settingsTexts = (language: ClientUiLanguage, appName: string): Record<SettingsTextKey, string> => ({
  ...TEXTS[language],
  "settings.subtitle": TEXTS[language]["settings.subtitle"].replace("{app}", appName),
});
