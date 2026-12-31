/** Dodo's words for deleting a book (DODO-LIB-10), on the computer and on the phone. */
import type { ClientUiLanguage } from "@space/shared/i18n";

const EN = {
  "deleteBook.more": "More",
  "deleteBook.action": "Delete",
  "deleteBook.ebook": "Delete the ebook",
  "deleteBook.audiobook": "Delete the audiobook",
  "deleteBook.both": "Delete both",
  "deleteBook.cancel": "Cancel",
  "deleteBook.title": "Delete {title}?",
  "deleteBook.body": "The book and every stored file of it are deleted from your library, on all your devices. This can’t be undone.",
  "deleteBook.ebookBody": "The ebook and every stored file of it are deleted from your library, on all your devices. The audiobook stays. This can’t be undone.",
  "deleteBook.audiobookBody": "The audiobook and every stored file of it are deleted from your library, on all your devices. The ebook stays. This can’t be undone.",
  "deleteBook.failed": "The book wasn’t deleted. Check your connection, then try again.",
};

export type DodoDeleteStringKey = keyof typeof EN;

export const DODO_DELETE_STRINGS: Record<ClientUiLanguage, typeof EN> = {
  en: EN,
  fr: {
    "deleteBook.more": "Plus",
    "deleteBook.action": "Supprimer",
    "deleteBook.ebook": "Supprimer l’ebook",
    "deleteBook.audiobook": "Supprimer le livre audio",
    "deleteBook.both": "Supprimer les deux",
    "deleteBook.cancel": "Annuler",
    "deleteBook.title": "Supprimer {title} ?",
    "deleteBook.body": "Le livre et tous ses fichiers stockés sont supprimés de votre bibliothèque, sur tous vos appareils. C’est définitif.",
    "deleteBook.ebookBody": "L’ebook et tous ses fichiers stockés sont supprimés de votre bibliothèque, sur tous vos appareils. Le livre audio reste. C’est définitif.",
    "deleteBook.audiobookBody": "Le livre audio et tous ses fichiers stockés sont supprimés de votre bibliothèque, sur tous vos appareils. L’ebook reste. C’est définitif.",
    "deleteBook.failed": "Le livre n’a pas été supprimé. Vérifiez votre connexion, puis réessayez.",
  },
  nl: {
    "deleteBook.more": "Meer",
    "deleteBook.action": "Verwijderen",
    "deleteBook.ebook": "Het e-book verwijderen",
    "deleteBook.audiobook": "Het luisterboek verwijderen",
    "deleteBook.both": "Allebei verwijderen",
    "deleteBook.cancel": "Annuleren",
    "deleteBook.title": "{title} verwijderen?",
    "deleteBook.body": "Het boek en elk opgeslagen bestand ervan worden uit je bibliotheek verwijderd, op al je apparaten. Dit kan niet ongedaan worden gemaakt.",
    "deleteBook.ebookBody": "Het e-book en elk opgeslagen bestand ervan worden uit je bibliotheek verwijderd, op al je apparaten. Het luisterboek blijft. Dit kan niet ongedaan worden gemaakt.",
    "deleteBook.audiobookBody": "Het luisterboek en elk opgeslagen bestand ervan worden uit je bibliotheek verwijderd, op al je apparaten. Het e-book blijft. Dit kan niet ongedaan worden gemaakt.",
    "deleteBook.failed": "Het boek is niet verwijderd. Controleer je verbinding en probeer het opnieuw.",
  },
  de: {
    "deleteBook.more": "Mehr",
    "deleteBook.action": "Löschen",
    "deleteBook.ebook": "E-Book löschen",
    "deleteBook.audiobook": "Hörbuch löschen",
    "deleteBook.both": "Beide löschen",
    "deleteBook.cancel": "Abbrechen",
    "deleteBook.title": "{title} löschen?",
    "deleteBook.body": "Das Buch und jede gespeicherte Datei davon werden aus deiner Bibliothek gelöscht, auf all deinen Geräten. Das kann nicht rückgängig gemacht werden.",
    "deleteBook.ebookBody": "Das E-Book und jede gespeicherte Datei davon werden aus deiner Bibliothek gelöscht, auf all deinen Geräten. Das Hörbuch bleibt. Das kann nicht rückgängig gemacht werden.",
    "deleteBook.audiobookBody": "Das Hörbuch und jede gespeicherte Datei davon werden aus deiner Bibliothek gelöscht, auf all deinen Geräten. Das E-Book bleibt. Das kann nicht rückgängig gemacht werden.",
    "deleteBook.failed": "Das Buch wurde nicht gelöscht. Prüfe deine Verbindung und versuche es noch einmal.",
  },
  es: {
    "deleteBook.more": "Más",
    "deleteBook.action": "Eliminar",
    "deleteBook.ebook": "Eliminar el ebook",
    "deleteBook.audiobook": "Eliminar el audiolibro",
    "deleteBook.both": "Eliminar los dos",
    "deleteBook.cancel": "Cancelar",
    "deleteBook.title": "¿Eliminar {title}?",
    "deleteBook.body": "El libro y todos sus archivos guardados se eliminan de tu biblioteca, en todos tus dispositivos. No se puede deshacer.",
    "deleteBook.ebookBody": "El ebook y todos sus archivos guardados se eliminan de tu biblioteca, en todos tus dispositivos. El audiolibro se queda. No se puede deshacer.",
    "deleteBook.audiobookBody": "El audiolibro y todos sus archivos guardados se eliminan de tu biblioteca, en todos tus dispositivos. El ebook se queda. No se puede deshacer.",
    "deleteBook.failed": "El libro no se ha eliminado. Comprueba tu conexión y vuelve a intentarlo.",
  },
};
