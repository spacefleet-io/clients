import type { ClientUiLanguage } from "@space/shared/i18n";
import type { ImportStringKey } from "@space/shared/importStrings";

/**
 * The sentences of the Jobs panel's import cards (UX-JOBS-01, UX-JOBS-02, UX-JOBS-03), written once for the desktop
 * apps. `{app}` is the app's name, filled by `importJobStrings`; the other `{…}` are filled when the sentence is shown.
 */
const EN = {
  "import.done": "Import done. Added: {imported}, already there: {skipped}, failed: {failed}",
  "jobs.title": "Jobs",
  "jobs.subtitle": "Active and recent jobs",
  "jobs.filterAll": "All",
  "jobs.filterActive": "Active",
  "jobs.filterQueued": "Queued",
  "jobs.filterCompleted": "Completed",
  "jobs.filterFailed": "Failed",
  "jobs.emptyTitle": "No imports yet",
  "jobs.emptySubtitle": "Imports you start with + show up here",
  "jobs.more.one": "{name} and {n} more",
  "jobs.more.other": "{name} and {n} more",
  "jobs.status.done": "Done",
  "jobs.status.failed": "Failed",
  "jobs.interrupted": "{app} closed before this import finished. Import the folder again to add what is missing.",
  "jobs.reason.files": "Show files",
  "jobs.failed.whatInterrupted": "{app} closed before this import finished.",
  "jobs.failed.whatConflict": "Other changes to the library kept arriving at the same time, so this import stopped.",
  "jobs.failed.what.missing": "This import stopped: its folder or files were moved or deleted after you chose them.",
  "jobs.failed.what.unreadable": "This import stopped: {app} could not read its files.",
  "jobs.failed.what.network": "This import stopped: the connection to SpaceFleet was lost.",
  "jobs.failed.what.other": "This import stopped because of an unexpected problem.",
  "jobs.failed.whatSomeFiles": "Some files were not added.",
  "jobs.failed.meaningMissing": "The folder is no longer where it was. Find it to import again.",
  "jobs.failed.meaningBusy": "Another import is under way. Try again once it ends.",
  "jobs.failed.actionImportAgain": "Import again",
  "jobs.failed.actionFindFolder": "Find the folder",
  "jobs.status.cancelled": "Cancelled",
  "jobs.status.review": "Ready to review",
  "jobs.status.uploading": "Uploading",
  "jobs.status.scanning": "Identifying",
};

type TableKey = keyof typeof EN;

const TABLES: Record<ClientUiLanguage, Record<TableKey, string>> = {
  en: EN,
  fr: {
    "import.done": "Import terminé. Ajoutés\u202f: {imported}, déjà présents\u202f: {skipped}, en échec\u202f: {failed}",
    "jobs.title": "Tâches",
    "jobs.subtitle": "Tâches actives et récentes",
    "jobs.filterAll": "Tout",
    "jobs.filterActive": "Actif",
    "jobs.filterQueued": "En attente",
    "jobs.filterCompleted": "Terminé",
    "jobs.filterFailed": "Échoué",
    "jobs.emptyTitle": "Aucun import pour l’instant",
    "jobs.emptySubtitle": "Les imports lancés avec + apparaissent ici",
    "jobs.more.one": "{name} et {n} autre",
    "jobs.more.other": "{name} et {n} autres",
    "jobs.status.done": "Terminé",
    "jobs.status.failed": "Échec",
    "jobs.interrupted": "{app} s’est fermé avant la fin de cet import. Importez à nouveau le dossier pour ajouter ce qui manque.",
    "jobs.reason.files": "Voir les fichiers",
    "jobs.failed.whatInterrupted": "{app} s’est fermé avant la fin de cet import.",
    "jobs.failed.whatConflict": "D’autres modifications de la bibliothèque arrivaient en même temps, cet import s’est donc arrêté.",
    "jobs.failed.what.missing": "Cet import s’est arrêté\u202f: son dossier ou ses fichiers ont été déplacés ou supprimés après votre choix.",
    "jobs.failed.what.unreadable": "Cet import s’est arrêté\u202f: {app} n’a pas pu lire ses fichiers.",
    "jobs.failed.what.network": "Cet import s’est arrêté\u202f: la connexion à SpaceFleet a été perdue.",
    "jobs.failed.what.other": "Cet import s’est arrêté à cause d’un problème inattendu.",
    "jobs.failed.whatSomeFiles": "Certains fichiers n’ont pas été ajoutés.",
    "jobs.failed.meaningMissing": "Le dossier n’est plus à son emplacement. Retrouvez-le pour importer à nouveau.",
    "jobs.failed.meaningBusy": "Un autre import est en cours. Réessayez quand il sera terminé.",
    "jobs.failed.actionImportAgain": "Importer à nouveau",
    "jobs.failed.actionFindFolder": "Retrouver le dossier",
    "jobs.status.cancelled": "Annulé",
    "jobs.status.review": "Prêt à vérifier",
    "jobs.status.uploading": "Transfert",
    "jobs.status.scanning": "Identification",
  },
  nl: {
    "import.done": "Import klaar. Toegevoegd: {imported}, al aanwezig: {skipped}, mislukt: {failed}",
    "jobs.title": "Taken",
    "jobs.subtitle": "Actieve en recente taken",
    "jobs.filterAll": "Alle",
    "jobs.filterActive": "Actief",
    "jobs.filterQueued": "In wachtrij",
    "jobs.filterCompleted": "Voltooid",
    "jobs.filterFailed": "Mislukt",
    "jobs.emptyTitle": "Nog geen imports",
    "jobs.emptySubtitle": "Imports die je met + start, verschijnen hier",
    "jobs.more.one": "{name} en nog {n}",
    "jobs.more.other": "{name} en nog {n}",
    "jobs.status.done": "Gereed",
    "jobs.status.failed": "Mislukt",
    "jobs.interrupted": "{app} werd gesloten voordat deze import klaar was. Importeer de map opnieuw om aan te vullen wat ontbreekt.",
    "jobs.reason.files": "Bestanden tonen",
    "jobs.failed.whatInterrupted": "{app} werd gesloten voordat deze import klaar was.",
    "jobs.failed.whatConflict": "Er kwamen steeds tegelijk andere wijzigingen in de bibliotheek binnen, dus deze import stopte.",
    "jobs.failed.what.missing": "Deze import is gestopt: de map of bestanden zijn verplaatst of verwijderd nadat je ze koos.",
    "jobs.failed.what.unreadable": "Deze import is gestopt: {app} kon de bestanden niet lezen.",
    "jobs.failed.what.network": "Deze import is gestopt: de verbinding met SpaceFleet is verbroken.",
    "jobs.failed.what.other": "Deze import is gestopt door een onverwacht probleem.",
    "jobs.failed.whatSomeFiles": "Sommige bestanden zijn niet toegevoegd.",
    "jobs.failed.meaningMissing": "De map staat niet meer waar hij stond. Zoek hem op om opnieuw te importeren.",
    "jobs.failed.meaningBusy": "Er loopt al een andere import. Probeer het opnieuw als die klaar is.",
    "jobs.failed.actionImportAgain": "Opnieuw importeren",
    "jobs.failed.actionFindFolder": "Map zoeken",
    "jobs.status.cancelled": "Geannuleerd",
    "jobs.status.review": "Klaar om na te kijken",
    "jobs.status.uploading": "Uploaden",
    "jobs.status.scanning": "Herkennen",
  },
  de: {
    "import.done": "Import fertig. Hinzugefügt: {imported}, schon vorhanden: {skipped}, fehlgeschlagen: {failed}",
    "jobs.title": "Aufträge",
    "jobs.subtitle": "Aktive und letzte Aufträge",
    "jobs.filterAll": "Alle",
    "jobs.filterActive": "Aktiv",
    "jobs.filterQueued": "In Warteschlange",
    "jobs.filterCompleted": "Abgeschlossen",
    "jobs.filterFailed": "Fehlgeschlagen",
    "jobs.emptyTitle": "Noch keine Importe",
    "jobs.emptySubtitle": "Importe, die du mit + startest, erscheinen hier",
    "jobs.more.one": "{name} und {n} weitere",
    "jobs.more.other": "{name} und {n} weitere",
    "jobs.status.done": "Fertig",
    "jobs.status.failed": "Fehlgeschlagen",
    "jobs.interrupted": "{app} wurde geschlossen, bevor dieser Import fertig war. Importiere den Ordner erneut, um Fehlendes hinzuzufügen.",
    "jobs.reason.files": "Dateien anzeigen",
    "jobs.failed.whatInterrupted": "{app} wurde geschlossen, bevor dieser Import fertig war.",
    "jobs.failed.whatConflict": "Gleichzeitig kamen immer wieder andere Änderungen an der Bibliothek an, deshalb wurde dieser Import angehalten.",
    "jobs.failed.what.missing": "Dieser Import wurde angehalten: Ordner oder Dateien wurden verschoben oder gelöscht, nachdem du sie ausgewählt hast.",
    "jobs.failed.what.unreadable": "Dieser Import wurde angehalten: {app} konnte die Dateien nicht lesen.",
    "jobs.failed.what.network": "Dieser Import wurde angehalten: Die Verbindung zu SpaceFleet ist abgebrochen.",
    "jobs.failed.what.other": "Dieser Import wurde wegen eines unerwarteten Problems angehalten.",
    "jobs.failed.whatSomeFiles": "Einige Dateien wurden nicht hinzugefügt.",
    "jobs.failed.meaningMissing": "Der Ordner ist nicht mehr dort, wo er war. Suche ihn, um erneut zu importieren.",
    "jobs.failed.meaningBusy": "Ein anderer Import läuft gerade. Versuche es erneut, wenn er fertig ist.",
    "jobs.failed.actionImportAgain": "Erneut importieren",
    "jobs.failed.actionFindFolder": "Ordner suchen",
    "jobs.status.cancelled": "Abgebrochen",
    "jobs.status.review": "Bereit zur Prüfung",
    "jobs.status.uploading": "Wird hochgeladen",
    "jobs.status.scanning": "Wird erkannt",
  },
  es: {
    "import.done": "Importación terminada. Añadidas: {imported}, ya estaban: {skipped}, con errores: {failed}",
    "jobs.title": "Tareas",
    "jobs.subtitle": "Tareas activas y recientes",
    "jobs.filterAll": "Todo",
    "jobs.filterActive": "Activo",
    "jobs.filterQueued": "En cola",
    "jobs.filterCompleted": "Completado",
    "jobs.filterFailed": "Fallido",
    "jobs.emptyTitle": "Aún no hay importaciones",
    "jobs.emptySubtitle": "Las importaciones que inicies con + aparecen aquí",
    "jobs.more.one": "{name} y {n} más",
    "jobs.more.other": "{name} y {n} más",
    "jobs.status.done": "Listo",
    "jobs.status.failed": "Fallido",
    "jobs.interrupted": "{app} se cerró antes de que terminara esta importación. Vuelve a importar la carpeta para añadir lo que falta.",
    "jobs.reason.files": "Ver archivos",
    "jobs.failed.whatInterrupted": "{app} se cerró antes de que terminara esta importación.",
    "jobs.failed.whatConflict": "Llegaban otros cambios a la biblioteca al mismo tiempo, así que esta importación se detuvo.",
    "jobs.failed.what.missing": "Esta importación se detuvo: su carpeta o sus archivos se movieron o eliminaron después de que los elegiste.",
    "jobs.failed.what.unreadable": "Esta importación se detuvo: {app} no pudo leer sus archivos.",
    "jobs.failed.what.network": "Esta importación se detuvo: se perdió la conexión con SpaceFleet.",
    "jobs.failed.what.other": "Esta importación se detuvo por un problema inesperado.",
    "jobs.failed.whatSomeFiles": "Algunos archivos no se añadieron.",
    "jobs.failed.meaningMissing": "La carpeta ya no está donde estaba. Búscala para volver a importar.",
    "jobs.failed.meaningBusy": "Hay otra importación en curso. Vuelve a intentarlo cuando termine.",
    "jobs.failed.actionImportAgain": "Volver a importar",
    "jobs.failed.actionFindFolder": "Buscar la carpeta",
    "jobs.status.cancelled": "Cancelada",
    "jobs.status.review": "Lista para revisar",
    "jobs.status.uploading": "Subiendo",
    "jobs.status.scanning": "Identificando",
  },
};

/** The sentences an app takes from the table with its name in them, to spread into its own strings. */
export const importJobStrings = (language: ClientUiLanguage, appName: string) =>
  Object.fromEntries(Object.entries(TABLES[language]).map(([key, text]) => [key, text.replaceAll("{app}", appName)])) as Record<TableKey, string>;

/** What the cards ask the app's translator for: both shared tables, and the app's own sentences naming what it imports. */
export type ImportJobTextKey =
  | TableKey
  | ImportStringKey
  | "import.scanning"
  | "import.scanningCount.one"
  | "import.scanningCount.other"
  | "import.review.ready"
  | "import.publishing"
  | "import.conflict"
  | "jobs.failed.what.unsupported"
  | "jobs.failed.meaningRetry"
  | "jobs.reason.unsupported.one"
  | "jobs.reason.unsupported.other";

export type ImportJobTranslate = (key: ImportJobTextKey, vars?: Record<string, string | number>) => string;
