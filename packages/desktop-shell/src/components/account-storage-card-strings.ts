import type { ClientUiLanguage } from "@space/shared/i18n";

/** The storage card's own words (STOR-UNIT-02), in the five client languages (UX-I18N-01); sizes come already written in the language. */
export type AccountStorageCardStrings = {
  used: (size: string) => string;
  percentUsed: (percent: number) => string;
  reserved: (size: string) => string;
  byApp: string;
  /** Shown instead of the limit for an account without one (ACCT-PLAN-14). */
  unlimited: string;
  upgrade: string;
  /** STOR-USE-01: opens the list of what each title takes. */
  titles: (app: string) => string;
  titlesLoading: string;
  titlesFailed: string;
  titlesRetry: string;
  titlesMore: string;
  /** The pieces that belong to no single title. */
  everythingElse: string;
  everythingElseHint: string;
  titlesInOtherApp: (app: string) => string;
};

export const accountStorageCardStrings: Record<ClientUiLanguage, AccountStorageCardStrings> = {
  en: {
    used: (size) => `${size} used`,
    percentUsed: (percent) => `${percent}% used`,
    reserved: (size) => `${size} reserved by active uploads`,
    byApp: "Storage by app",
    unlimited: "Admin: unlimited storage",
    upgrade: "Upgrade plan",
    titles: (app) => `See what takes space in ${app}`,
    titlesLoading: "Adding up your titles…",
    titlesFailed: "Couldn't load what takes space.",
    titlesRetry: "Try again",
    titlesMore: "Show more",
    everythingElse: "Everything else",
    everythingElseHint: "Shared photos, uploads in progress and files waiting to be cleaned up",
    titlesInOtherApp: (app) => `Open ${app} to see what takes space there`,
  },
  fr: {
    used: (size) => `${size} utilisés`,
    percentUsed: (percent) => `${percent}\u202f% utilisés`,
    reserved: (size) => `${size} réservés par les envois en cours`,
    byApp: "Stockage par application",
    unlimited: "Admin\u202f: stockage illimité",
    upgrade: "Changer de forfait",
    titles: (app) => `Voir ce qui prend de la place dans ${app}`,
    titlesLoading: "Calcul de la place prise par vos titres…",
    titlesFailed: "Impossible de charger ce qui prend de la place.",
    titlesRetry: "Réessayer",
    titlesMore: "Afficher plus",
    everythingElse: "Tout le reste",
    everythingElseHint: "Photos partagées, envois en cours et fichiers en attente de nettoyage",
    titlesInOtherApp: (app) => `Ouvrez ${app} pour voir ce qui y prend de la place`,
  },
  nl: {
    used: (size) => `${size} gebruikt`,
    percentUsed: (percent) => `${percent}% gebruikt`,
    reserved: (size) => `${size} gereserveerd voor lopende uploads`,
    byApp: "Opslag per app",
    unlimited: "Admin: onbeperkte opslag",
    upgrade: "Groter abonnement kiezen",
    titles: (app) => `Bekijk wat ruimte inneemt in ${app}`,
    titlesLoading: "Je titels worden opgeteld…",
    titlesFailed: "Kan niet laden wat ruimte inneemt.",
    titlesRetry: "Opnieuw proberen",
    titlesMore: "Meer tonen",
    everythingElse: "Al het andere",
    everythingElseHint: "Gedeelde foto's, lopende uploads en bestanden die nog worden opgeruimd",
    titlesInOtherApp: (app) => `Open ${app} om te zien wat daar ruimte inneemt`,
  },
  de: {
    used: (size) => `${size} belegt`,
    percentUsed: (percent) => `${percent}\u00a0% belegt`,
    reserved: (size) => `${size} für laufende Uploads reserviert`,
    byApp: "Speicher pro App",
    unlimited: "Admin: unbegrenzter Speicher",
    upgrade: "Größeren Tarif wählen",
    titles: (app) => `Anzeigen, was in ${app} Platz belegt`,
    titlesLoading: "Deine Titel werden zusammengerechnet…",
    titlesFailed: "Was Platz belegt, konnte nicht geladen werden.",
    titlesRetry: "Erneut versuchen",
    titlesMore: "Mehr anzeigen",
    everythingElse: "Alles andere",
    everythingElseHint: "Gemeinsam genutzte Fotos, laufende Uploads und Dateien, die noch aufgeräumt werden",
    titlesInOtherApp: (app) => `Öffne ${app}, um zu sehen, was dort Platz belegt`,
  },
  es: {
    used: (size) => `${size} usados`,
    percentUsed: (percent) => `${percent}\u00a0% usado`,
    reserved: (size) => `${size} reservados para subidas en curso`,
    byApp: "Almacenamiento por app",
    unlimited: "Admin: almacenamiento ilimitado",
    upgrade: "Mejorar el plan",
    titles: (app) => `Ver qué ocupa espacio en ${app}`,
    titlesLoading: "Sumando tus títulos…",
    titlesFailed: "No se pudo cargar qué ocupa espacio.",
    titlesRetry: "Reintentar",
    titlesMore: "Mostrar más",
    everythingElse: "Todo lo demás",
    everythingElseHint: "Fotos compartidas, subidas en curso y archivos pendientes de limpiar",
    titlesInOtherApp: (app) => `Abre ${app} para ver qué ocupa espacio allí`,
  },
};
