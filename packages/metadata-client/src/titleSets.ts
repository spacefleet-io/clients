// LIB-LANG-03 / ACCT-PROF-03 (Chris 2026-12-09): fills each matched film's per-language title sets in the background,
// and converts a library from the old tidy-up (`title_variants_v1:`) the first time it meets a film. The media row is
// never rewritten: what each screen shows is picked at draw time (`pickTitleArt`). For each film:
//   - the sets for `wantedSetLanguages` are fetched when missing (the old note's original set is reused as is);
//   - the first time (no sets row yet), a row title no catalogue name matches, in any app language, was the user's
//     rename: it is kept as `title_edit_v2:` before the sets are written, so a crash in between never loses it;
//   - an edit kept before every app language was checked (no `confirmed`) is checked once: a catalogue name is
//     cleared, a real rename is marked `confirmed` and never looked up again;
//   - a set whose title is the row's reuses the row's copied pictures; the set the account's option shows gets its
//     catalog pictures copied into the user's storage (META-ART-01); the others keep catalog paths until shown;
//   - a row is written only when its facts changed, so a second run makes no lookup and no write.
// Stops when the ticket reserve says so or the app asks it to yield; every write is final, the next run resumes.
// Portable: no React, no DOM, no node:*.
import { CLIENT_UI_LANGUAGES } from "@space/shared/i18n";
import { normalizeMediaLanguageCode } from "@space/shared/mediaLanguageDisplay";
import { needsTitleFallback, parseTitleVariants, titleVariantsKey, type TitleArt, type TitleLanguage } from "@space/shared/titleLanguage";
import {
  isCatalogueName,
  isCopiedPicture,
  parseTitleEdit,
  parseTitleSets,
  serializeTitleEdit,
  serializeTitleSets,
  shownSetLanguage,
  titleEditKey,
  titleSetsKey,
  wantedSetLanguages,
  type TitleSets,
} from "@space/shared/titleSets";
import { legacyRowLanguage, type AskTitleArt, type TitleVariantsMedia } from "./titleVariants";

/** One movie or show of the library, as its media row holds it. */
export type TitleSetsMedia = TitleVariantsMedia;

/** The open library, as each app reads and writes it: synced `setting.set` rows only. */
export interface TitleSetsLibrary {
  listMedia(): Promise<readonly TitleSetsMedia[]>;
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export type FillTitleSetsDeps = {
  library: TitleSetsLibrary;
  details: AskTitleArt;
  /** The account's language (server `users.ui_language`), never the device's screen language. */
  accountLanguage: string;
  /** The account-wide option; decides which set's pictures are copied. */
  titleLanguage: TitleLanguage;
  /** The old pinned `library_metadata_language`, for rename detection on a library without notes. */
  legacyLibraryLanguage?: string | null;
  /** Checked before each lookup and upload; false stops the run. */
  canSpend?: () => boolean | Promise<boolean>;
  /** Checked between films; true stops the run so a lookup the user waits for goes first. */
  shouldYield?: () => boolean;
  /** Copies one catalog picture into the user's storage (META-ART-01). Without it pictures stay catalog paths. */
  uploadArtwork?: (kind: "poster" | "backdrop", path: string) => Promise<{ status: "ok"; key: string } | { status: string }>;
  now?: () => string;
  onError?: (mediaId: string, error: unknown) => void;
  log?: (event: string, fields: Record<string, unknown>) => void;
};

export type FillTitleSetsResult = {
  checked: number;
  lookups: number;
  uploads: number;
  setsWritten: number;
  editsWritten: number;
  notesCleared: number;
  failed: number;
  /** Stopped before the end (tickets, yield): the next run resumes. */
  stopped: boolean;
};

/** Thrown inside one film when the ticket reserve is spent: nothing of that film is written. */
class OutOfTickets extends Error {}

const factsText = (record: TitleSets | null) => (record ? serializeTitleSets({ ...record, fetchedAt: "" }) : "");

export const fillTitleSets = async (deps: FillTitleSetsDeps): Promise<FillTitleSetsResult> => {
  const { library, details, titleLanguage, legacyLibraryLanguage, canSpend, shouldYield, uploadArtwork, onError } = deps;
  const now = deps.now ?? (() => new Date().toISOString());
  const log = deps.log ?? (() => {});
  const account = normalizeMediaLanguageCode(deps.accountLanguage);
  const result: FillTitleSetsResult = {
    checked: 0,
    lookups: 0,
    uploads: 0,
    setsWritten: 0,
    editsWritten: 0,
    notesCleared: 0,
    failed: 0,
    stopped: false,
  };
  const spend = async () => {
    if (canSpend && !(await canSpend())) throw new OutOfTickets();
  };

  log("titleSets.fill.start", { account, titleLanguage });
  for (const media of await library.listMedia()) {
    if (shouldYield?.()) {
      result.stopped = true;
      break;
    }
    if (media.catalogId === null) continue;
    const catalogId = media.catalogId;
    result.checked += 1;
    try {
      const ask = async (language: string): Promise<TitleArt | null> => {
        await spend();
        result.lookups += 1;
        const item = (await details(media.type, catalogId, language)).item;
        const title = item.title?.trim();
        if (!title) return null;
        // The row's copies are this language's pictures when the row holds this title: nothing to copy again.
        const sameAsRow = isCatalogueName(title, [media.title]);
        return {
          title,
          posterPath: sameAsRow && isCopiedPicture(media.posterPath) ? media.posterPath : item.posterPath,
          backdropPath: sameAsRow && isCopiedPicture(media.backdropPath) ? media.backdropPath : item.backdropPath,
        };
      };

      const setsKey = titleSetsKey(media.id);
      const noteKey = titleVariantsKey(media.id);
      const storedText = await library.read(setsKey);
      const stored = parseTitleSets(storedText);
      const noteText = await library.read(noteKey);
      const note = parseTitleVariants(noteText);
      const sets: Record<string, TitleArt> = { ...(stored?.sets ?? {}) };

      const fill = async (language: string) => {
        if (sets[language]) return;
        const fromNote = note?.original;
        if (fromNote && normalizeMediaLanguageCode(fromNote.language) === language && !needsTitleFallback(fromNote.title)) {
          sets[language] = { title: fromNote.title, posterPath: fromNote.posterPath, backdropPath: fromNote.backdropPath };
          return;
        }
        const art = await ask(language);
        if (art) sets[language] = art;
      };
      await fill(account);
      for (const language of wantedSetLanguages(media, account, sets[account])) await fill(language);

      // One-time conversion: the old tidy-up, or an import on a screen in another language, wrote its language into
      // the row; a row title that is none of the catalogue's names was the user's rename and becomes the edit.
      let edit: string | null = null;
      const storedEdit = parseTitleEdit(await library.read(titleEditKey(media.id)));
      const unchecked = storedEdit
        ? !storedEdit.confirmed && !storedEdit.posterPath && !storedEdit.backdropPath && storedEdit.title === media.title
        : !stored;
      if (unchecked) {
        const names = [...Object.values(sets).map((set) => set.title), media.originalTitle, note?.rowTitle, note?.original?.title];
        let renamed = !isCatalogueName(media.title, names);
        // The likeliest language first, so most rows need one lookup.
        const languages = new Set([legacyRowLanguage(media, legacyLibraryLanguage, account), ...CLIENT_UI_LANGUAGES.map(({ code }) => code)]);
        for (const language of languages) {
          if (!renamed) break;
          if (language === "und" || sets[language]) continue;
          const art = await ask(language);
          renamed = !art || !isCatalogueName(media.title, [art.title]);
        }
        if (renamed) {
          edit = serializeTitleEdit({
            title: media.title,
            posterPath: null,
            backdropPath: null,
            updatedAt: storedEdit?.updatedAt ?? now(),
            confirmed: true,
          });
        } else if (storedEdit) edit = "";
        log("titleSets.fill.convert", { mediaId: media.id, renamed, hadEdit: !!storedEdit, names: names.filter(Boolean).length });
      }

      // The shown set's pictures are copied into the user's storage; a failed copy keeps the catalog path for next time.
      const shown = shownSetLanguage(media, { sets, fetchedAt: "" }, titleLanguage, account);
      if (shown && uploadArtwork) {
        for (const [field, kind] of [["posterPath", "poster"], ["backdropPath", "backdrop"]] as const) {
          const path = sets[shown][field];
          if (!path || isCopiedPicture(path)) continue;
          await spend();
          result.uploads += 1;
          const outcome = await uploadArtwork(kind, path);
          if (outcome.status === "ok" && "key" in outcome) sets[shown] = { ...sets[shown], [field]: outcome.key };
          else if (outcome.status === "missing") sets[shown] = { ...sets[shown], [field]: null };
          else log("titleSets.fill.uploadKept", { mediaId: media.id, field, status: outcome.status });
        }
      }

      if (edit !== null) {
        await library.write(titleEditKey(media.id), edit);
        result.editsWritten += 1;
      }
      const next: TitleSets = { sets, fetchedAt: now() };
      if (Object.keys(sets).length > 0 && factsText(next) !== factsText(stored)) {
        await library.write(setsKey, serializeTitleSets(next));
        result.setsWritten += 1;
        log("titleSets.fill.written", { mediaId: media.id, languages: Object.keys(sets).sort(), shown });
      }
      if (noteText && Object.keys(sets).length > 0) {
        await library.write(noteKey, "");
        result.notesCleared += 1;
      }
    } catch (error) {
      if (error instanceof OutOfTickets) {
        result.stopped = true;
        break;
      }
      result.failed += 1;
      log("titleSets.fill.failed", { mediaId: media.id, error: error instanceof Error ? error.message : String(error) });
      onError?.(media.id, error);
    }
  }
  log("titleSets.fill.done", { ...result });
  return result;
};
