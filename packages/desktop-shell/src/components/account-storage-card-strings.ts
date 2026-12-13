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
};

export const accountStorageCardStrings: Record<ClientUiLanguage, AccountStorageCardStrings> = {
  en: {
    used: (size) => `${size} used`,
    percentUsed: (percent) => `${percent}% used`,
    reserved: (size) => `${size} reserved by active uploads`,
    byApp: "Storage by app",
    unlimited: "Admin: unlimited storage",
    upgrade: "Upgrade plan",
  },
  fr: {
    used: (size) => `${size} utilisés`,
    percentUsed: (percent) => `${percent}\u202f% utilisés`,
    reserved: (size) => `${size} réservés par les envois en cours`,
    byApp: "Stockage par application",
    unlimited: "Admin\u202f: stockage illimité",
    upgrade: "Changer de forfait",
  },
  nl: {
    used: (size) => `${size} gebruikt`,
    percentUsed: (percent) => `${percent}% gebruikt`,
    reserved: (size) => `${size} gereserveerd voor lopende uploads`,
    byApp: "Opslag per app",
    unlimited: "Admin: onbeperkte opslag",
    upgrade: "Groter abonnement kiezen",
  },
  de: {
    used: (size) => `${size} belegt`,
    percentUsed: (percent) => `${percent}\u00a0% belegt`,
    reserved: (size) => `${size} für laufende Uploads reserviert`,
    byApp: "Speicher pro App",
    unlimited: "Admin: unbegrenzter Speicher",
    upgrade: "Größeren Tarif wählen",
  },
  es: {
    used: (size) => `${size} usados`,
    percentUsed: (percent) => `${percent}\u00a0% usado`,
    reserved: (size) => `${size} reservados para subidas en curso`,
    byApp: "Almacenamiento por app",
    unlimited: "Admin: almacenamiento ilimitado",
    upgrade: "Mejorar el plan",
  },
};
