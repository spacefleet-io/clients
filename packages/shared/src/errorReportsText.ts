import type { ClientUiLanguage } from "./i18n";

/** The line above every "send error reports" choice and its link to the privacy policy (REL-LOG-06), one wording for every app. */
export const ERROR_REPORTS_TEXT: Record<ClientUiLanguage, { body: string; link: string }> = {
  en: { body: "Reports are anonymous and help us a lot to fix bugs 🙂", link: "What's in a report?" },
  fr: { body: "Les rapports sont anonymes et nous aident beaucoup à corriger les bugs 🙂", link: "Que contient un rapport\u202f?" },
  nl: { body: "Rapporten zijn anoniem en helpen ons enorm om bugs op te lossen 🙂", link: "Wat staat er in een rapport?" },
  de: { body: "Berichte sind anonym und helfen uns sehr, Fehler zu beheben 🙂", link: "Was steht in einem Bericht?" },
  es: { body: "Los informes son anónimos y nos ayudan mucho a corregir errores 🙂", link: "¿Qué contiene un informe?" },
};
