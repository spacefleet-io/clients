/**
 * The lyrics files of a drop in the import review (PAR-LYR-09, Chris 2026-11-27). Every drop opens the review: a
 * `.lrc`/`.txt` file is placed on a song of the same import first, then on one of the library (by its header, its
 * name, then its folders), and the user can always change or remove where it goes. A placement the review is not sure
 * of is never applied until the user picks the song. With songs in the drop, each song shows its lyrics file on a line
 * of its own under it and the files placed nowhere wait at the end of the list; a drop of lyrics files alone lists one
 * row per file.
 */
import { useState } from "react";
import { FileText, X } from "lucide-react";
import { Button, ImportReviewBadge, ImportReviewSection, Input } from "@space/ui";
import { parrotLyricsProblemText } from "@space/ui/parrot/own-lyrics";
import { parrotComparableName, type ParrotLyricsProblem } from "@space/parrot-core";
import { parrotLyricsSongKey, type ParrotImportLyrics, type ParrotImportLyricsState } from "@space/parrot-ingest/review";
import { problemLabels } from "./ownLyrics";
import type { Translate } from "./i18n";

const RESULTS = 8;

/** The search a lyrics file's "Change" opens: the import's songs first, then the library's, by name. */
function SongSearch({ t, lyrics, file, onClose }: { t: Translate; lyrics: ParrotImportLyrics; file: string; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const words = parrotComparableName(query).split(" ").filter(Boolean);
  const found = words.length === 0 ? [] : lyrics.options.filter((option) => words.every((word) => option.search.includes(word))).slice(0, RESULTS);
  return (
    <div className="mt-2 space-y-1.5 rounded-lg border border-border/60 bg-background/60 p-2" data-testid="import-lyrics-search">
      <div className="flex items-center gap-1.5">
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("import.lyrics.search")}
          aria-label={t("import.lyrics.search")}
          className="h-8 text-sm"
          data-testid="import-lyrics-search-input"
        />
        <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={t("import.lyrics.close")} onClick={onClose}>
          <X className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      {words.length > 0 && found.length === 0 ? <div className="px-1 text-xs text-muted-foreground">{t("import.lyrics.noResult")}</div> : null}
      {found.map((option) => (
        <button
          key={option.key}
          type="button"
          className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
          onClick={() => {
            lyrics.pick(file, option.song);
            onClose();
          }}
          data-testid="import-lyrics-result"
          data-song={option.key}
        >
          <span className="min-w-0 flex-1 truncate">
            {option.title}
            <span className="text-muted-foreground"> · {[option.artist, option.album].filter(Boolean).join(" · ")}</span>
          </span>
          {option.here ? <ImportReviewBadge>{t("import.lyrics.here")}</ImportReviewBadge> : null}
        </button>
      ))}
    </div>
  );
}

const problemText = (t: Translate, problem: ParrotLyricsProblem | "unreadable") =>
  problem === "unreadable" ? t("import.lyrics.unreadable") : parrotLyricsProblemText(problem, problemLabels(t));

/** The line under an import song that has a lyrics file: "Lyrics: Song.lrc · Change · Remove". */
export function ImportLyricsLine({ t, lyrics, songFile }: { t: Translate; lyrics: ParrotImportLyrics; songFile: string }) {
  const [searching, setSearching] = useState(false);
  const state = lyrics.onSong.get(parrotLyricsSongKey({ file: songFile }));
  if (!state) return null;
  return (
    <div className="border-b border-border/30 bg-muted/10 py-1.5 pl-[4.75rem] pr-3 text-xs text-muted-foreground" data-testid="import-song-lyrics" data-file={songFile} data-lyrics={state.item.name}>
      <div className="flex min-w-0 items-center gap-1.5">
        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 truncate" title={state.item.file}>
          {t("import.lyrics.line", { file: state.item.name })}
        </span>
        <span aria-hidden>·</span>
        <button type="button" className="shrink-0 font-medium text-foreground hover:underline" onClick={() => setSearching((open) => !open)} data-testid="import-song-lyrics-change">
          {t("import.lyrics.change")}
        </button>
        <span aria-hidden>·</span>
        <button type="button" className="shrink-0 font-medium text-foreground hover:underline" onClick={() => lyrics.pick(state.item.file, null)} data-testid="import-song-lyrics-remove">
          {t("import.lyrics.remove")}
        </button>
      </div>
      {searching ? <SongSearch t={t} lyrics={lyrics} file={state.item.file} onClose={() => setSearching(false)} /> : null}
    </div>
  );
}

/** One lyrics file's row: its name, the song it goes on (artist · album · song), how sure that is, and "Change". */
function LyricsRow({ t, lyrics, state }: { t: Translate; lyrics: ParrotImportLyrics; state: ParrotImportLyricsState }) {
  const [searching, setSearching] = useState(false);
  const { item } = state;
  const guess = !state.song && item.guess && !item.problem ? lyrics.optionOf.get(parrotLyricsSongKey(item.guess.source === "import" ? { file: item.guess.id } : { trackId: item.guess.id })) : undefined;
  const shown = state.song ? lyrics.optionOf.get(parrotLyricsSongKey(state.song)) : guess;
  const tone = state.song ? undefined : "attention";
  const badge = item.problem ? null : state.how === "matched" ? t("import.lyrics.matched") : state.how === "chosen" ? t("import.lyrics.chosen") : guess ? t("import.lyrics.unsure") : t("import.lyrics.none");
  return (
    <div className="border-b border-border/30 px-4 py-2.5 text-sm last:border-b-0" data-testid="import-lyrics-file" data-file={item.name} data-state={state.how ?? (item.problem ? "problem" : guess ? "unsure" : "none")}>
      <div className="flex min-w-0 items-center gap-2">
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium" title={item.file}>
          {item.name}
        </span>
        {badge ? (
          <ImportReviewBadge tone={tone} data-testid="import-lyrics-confidence">
            {badge}
          </ImportReviewBadge>
        ) : null}
      </div>
      {item.problem ? (
        <div className="mt-1 pl-6 text-xs text-amber-300" data-testid="import-lyrics-problem">
          {problemText(t, item.problem)}
        </div>
      ) : (
        <div className="mt-1 flex min-w-0 items-center gap-2 pl-6 text-xs text-muted-foreground">
          <span className={`min-w-0 flex-1 truncate ${state.song ? "" : "italic"}`} data-testid="import-lyrics-song">
            {shown ? [shown.artist, shown.album, shown.title].filter(Boolean).join(" · ") : t("import.lyrics.choose")}
          </span>
          {guess ? (
            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => lyrics.pick(item.file, guess.song)} data-testid="import-lyrics-use">
              {t("import.lyrics.use")}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setSearching((open) => !open)} data-testid="import-lyrics-change">
            {t("import.lyrics.change")}
          </Button>
        </div>
      )}
      {searching ? <SongSearch t={t} lyrics={lyrics} file={item.file} onClose={() => setSearching(false)} /> : null}
    </div>
  );
}

/**
 * The lyrics files as a list: every file when the drop held lyrics files alone (`all`), else under "Lyrics files to
 * place" only the files on no song (the others show under their songs).
 */
export function ImportLyricsList({ t, lyrics, all }: { t: Translate; lyrics: ParrotImportLyrics; all: boolean }) {
  const shown = all ? lyrics.states : lyrics.states.filter((state) => !state.song);
  if (shown.length === 0) return null;
  return (
    <div data-testid={all ? "import-lyrics-files" : "import-lyrics-to-place"}>
      <ImportReviewSection tone={all ? undefined : "attention"} className="pt-3">
        {t(all ? "import.lyrics.files" : "import.lyrics.toPlace")}
      </ImportReviewSection>
      {shown.map((state) => (
        <LyricsRow key={state.item.file} t={t} lyrics={lyrics} state={state} />
      ))}
    </div>
  );
}
