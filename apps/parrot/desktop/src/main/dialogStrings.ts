/**
 * The file-type names the main process writes in the system's file picker (an album's cover image, song files), in
 * the five app languages (UX-I18N-02). The tray and menu words are shared with Badger (`MAIN_SHELL_STRINGS`); the
 * screens' words live in the renderer (`src/renderer/src/i18n.ts`). The language is the one saved in setup.
 */
import type { ParrotLanguage } from "../shared/ipc";

export type DialogStrings = { imageFiles: string; audioFiles: string };

export const DIALOG_STRINGS: Record<ParrotLanguage, DialogStrings> = {
  en: { imageFiles: "Images", audioFiles: "Music files" },
  fr: { imageFiles: "Images", audioFiles: "Fichiers audio" },
  nl: { imageFiles: "Afbeeldingen", audioFiles: "Muziekbestanden" },
  de: { imageFiles: "Bilder", audioFiles: "Musikdateien" },
  es: { imageFiles: "Imágenes", audioFiles: "Archivos de música" },
};
