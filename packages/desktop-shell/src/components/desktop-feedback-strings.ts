import type { ClientUiLanguage } from "@space/shared/i18n";

/**
 * Every sentence of the desktop "Send feedback" form (UX-SUP-05), with the note that the error log goes along
 * (UX-SUP-02), and the "Open log folder" row next to it in Settings > Help & feedback (UX-SUP-08).
 */
export type DesktopFeedbackStringKey = "title" | "send" | "cancel" | "sent" | "error" | "logNote" | "logFolder" | "logFolderBody";

/**
 * The form's text in the five client languages (UX-I18N-01), shared by Badger desktop and Parrot desktop so neither
 * keeps its own copy (REL-FAM-02, REL-FAM-05). The phones' form (`@space/mobile-shell`) has its own sentences: it
 * names the outcome of each refusal and has no Cancel, so the two are not one text.
 */
export const desktopFeedbackStrings: Record<ClientUiLanguage, Record<DesktopFeedbackStringKey, string>> = {
  en: {
    title: "Tell us what you think",
    send: "Send",
    cancel: "Cancel",
    sent: "Thanks, we got it.",
    error: "Could not send. Try again.",
    logNote: "The app's log goes along to help us find a problem. It contains no titles or file names.",
    logFolder: "Open log folder",
    logFolderBody: "The app's log files on this computer, to read what happened or attach to a message.",
  },
  fr: {
    title: "Dites-nous ce que vous en pensez",
    send: "Envoyer",
    cancel: "Annuler",
    sent: "Merci, c’est bien reçu.",
    error: "Envoi impossible. Réessayez.",
    logNote: "Le journal de l’application est joint pour nous aider à trouver un problème. Il ne contient ni titres ni noms de fichiers.",
    logFolder: "Ouvrir le dossier des journaux",
    logFolderBody: "Les fichiers journaux de l’application sur cet ordinateur, pour lire ce qui s’est passé ou les joindre à un message.",
  },
  nl: {
    title: "Vertel ons wat je ervan vindt",
    send: "Versturen",
    cancel: "Annuleren",
    sent: "Bedankt, ontvangen.",
    error: "Versturen mislukt. Probeer het opnieuw.",
    logNote: "Het logboek van de app gaat mee om ons te helpen een probleem te vinden. Het bevat geen titels of bestandsnamen.",
    logFolder: "Logboekmap openen",
    logFolderBody: "De logbestanden van de app op deze computer, om te lezen wat er gebeurde of mee te sturen in een bericht.",
  },
  de: {
    title: "Sag uns, was du denkst",
    send: "Senden",
    cancel: "Abbrechen",
    sent: "Danke, ist angekommen.",
    error: "Senden fehlgeschlagen. Versuche es erneut.",
    logNote: "Das Protokoll der App wird mitgeschickt, damit wir ein Problem finden. Es enthält keine Titel oder Dateinamen.",
    logFolder: "Protokollordner öffnen",
    logFolderBody: "Die Protokolldateien der App auf diesem Computer, um nachzulesen, was passiert ist, oder sie einer Nachricht anzuhängen.",
  },
  es: {
    title: "Cuéntanos qué opinas",
    send: "Enviar",
    cancel: "Cancelar",
    sent: "Gracias, lo recibimos.",
    error: "No se pudo enviar. Vuelve a intentarlo.",
    logNote: "El registro de la app se adjunta para ayudarnos a encontrar un problema. No contiene títulos ni nombres de archivos.",
    logFolder: "Abrir carpeta de registros",
    logFolderBody: "Los archivos de registro de la app en este equipo, para leer qué pasó o adjuntarlos a un mensaje.",
  },
};
