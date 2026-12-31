import type { ClientUiLanguage } from "./i18n";

/**
 * Words of the search palette (UX-SEARCH-01), in the five client languages, kept here once for Badger desktop,
 * the Badger web player, Parrot desktop, the Parrot web player and Dodo (REL-FAM-02). Shaped as `SearchPaletteLabels`
 * of `@space/ui`.
 */
export type SearchPaletteProduct = "badger" | "parrot" | "dodo";

export type SearchPaletteStrings = {
  title: string;
  placeholder: string;
  empty: string;
  hint: string;
  matchedVia: string;
  kinds: Record<string, string>;
};

type LanguageStrings = {
  title: string;
  empty: string;
  hint: string;
  badger: { placeholder: string; matchedVia: string };
  parrot: { placeholder: string; matchedVia: string };
  dodo: { placeholder: string; matchedVia: string };
  kinds: { movie: string; tv: string; artist: string; album: string; song: string; playlist: string; tag: string; genre: string; book: string; audiobook: string; manga: string; comic: string; author: string; series: string };
};

const STRINGS: Record<ClientUiLanguage, LanguageStrings> = {
  en: {
    title: "Search",
    empty: "Nothing matches.",
    hint: "Type to search. ↑ ↓ to move, Enter to open, Esc to close.",
    badger: { placeholder: "Search titles and people", matchedVia: "With" },
    parrot: { placeholder: "Search artists, albums, songs, genres, playlists and tags", matchedVia: "By" },
    dodo: { placeholder: "Search books, authors and series", matchedVia: "By" },
    kinds: { movie: "Movie", tv: "TV show", artist: "Artist", album: "Album", song: "Song", playlist: "Playlist", tag: "Tag", genre: "Genre", book: "Book", audiobook: "Audiobook", manga: "Manga", comic: "Comic", author: "Author", series: "Series" },
  },
  fr: {
    title: "Rechercher",
    empty: "Aucun résultat.",
    hint: "Tapez pour chercher. ↑ ↓ pour vous déplacer, Entrée pour ouvrir, Échap pour fermer.",
    badger: { placeholder: "Chercher des titres et des personnes", matchedVia: "Avec" },
    parrot: { placeholder: "Chercher des artistes, albums, morceaux, genres, playlists et tags", matchedVia: "Par" },
    dodo: { placeholder: "Chercher des livres, auteurs et séries", matchedVia: "De" },
    kinds: { movie: "Film", tv: "Série", artist: "Artiste", album: "Album", song: "Morceau", playlist: "Playlist", tag: "Tag", genre: "Genre", book: "Livre", audiobook: "Livre audio", manga: "Manga", comic: "BD", author: "Auteur", series: "Série" },
  },
  nl: {
    title: "Zoeken",
    empty: "Niets gevonden.",
    hint: "Typ om te zoeken. ↑ ↓ om te bewegen, Enter om te openen, Esc om te sluiten.",
    badger: { placeholder: "Zoek titels en personen", matchedVia: "Met" },
    parrot: { placeholder: "Zoek artiesten, albums, nummers, genres, afspeellijsten en tags", matchedVia: "Door" },
    dodo: { placeholder: "Zoek boeken, auteurs en series", matchedVia: "Door" },
    kinds: { movie: "Film", tv: "Serie", artist: "Artiest", album: "Album", song: "Nummer", playlist: "Afspeellijst", tag: "Tag", genre: "Genre", book: "Boek", audiobook: "Luisterboek", manga: "Manga", comic: "Strip", author: "Auteur", series: "Serie" },
  },
  de: {
    title: "Suchen",
    empty: "Nichts gefunden.",
    hint: "Tippen zum Suchen. ↑ ↓ zum Bewegen, Enter zum Öffnen, Esc zum Schließen.",
    badger: { placeholder: "Titel und Personen suchen", matchedVia: "Mit" },
    parrot: { placeholder: "Künstler, Alben, Songs, Genres, Playlists und Tags suchen", matchedVia: "Von" },
    dodo: { placeholder: "Bücher, Autoren und Reihen suchen", matchedVia: "Von" },
    kinds: { movie: "Film", tv: "Serie", artist: "Künstler", album: "Album", song: "Song", playlist: "Playlist", tag: "Tag", genre: "Genre", book: "Buch", audiobook: "Hörbuch", manga: "Manga", comic: "Comic", author: "Autor", series: "Reihe" },
  },
  es: {
    title: "Buscar",
    empty: "No hay resultados.",
    hint: "Escribe para buscar. ↑ ↓ para moverte, Intro para abrir, Esc para cerrar.",
    badger: { placeholder: "Buscar títulos y personas", matchedVia: "Con" },
    parrot: { placeholder: "Buscar artistas, álbumes, canciones, géneros, playlists y etiquetas", matchedVia: "De" },
    dodo: { placeholder: "Buscar libros, autores y series", matchedVia: "De" },
    kinds: { movie: "Película", tv: "Serie", artist: "Artista", album: "Álbum", song: "Canción", playlist: "Playlist", tag: "Etiqueta", genre: "Género", book: "Libro", audiobook: "Audiolibro", manga: "Manga", comic: "Cómic", author: "Autor", series: "Serie" },
  },
};

const languageOf = (language: string | undefined): ClientUiLanguage => {
  const base = (language ?? "en").slice(0, 2).toLowerCase();
  return (base in STRINGS ? base : "en") as ClientUiLanguage;
};

/** The palette's words for `product` in `language` (any code outside the five falls back to English). */
export const searchPaletteStrings = (product: SearchPaletteProduct, language: string | undefined): SearchPaletteStrings => {
  const strings = STRINGS[languageOf(language)];
  return { title: strings.title, empty: strings.empty, hint: strings.hint, ...strings[product], kinds: strings.kinds };
};

/**
 * Words of the phone's search (UX-PHONE-12): the centre button of the bottom bar and the search it opens, with its
 * result groups. `more` holds `{{count}}`, the matches of a group beyond those it shows. The placeholder names only what
 * is searched (the field already shows a magnifier): the desktop's "Search …" sentence does not fit a phone's field.
 */
export type PhoneSearchStrings = {
  button: string;
  placeholder: string;
  hint: string;
  empty: string;
  close: string;
  clear: string;
  more: string;
  groups: Record<string, string>;
};

type PhoneProductStrings<G extends string> = { placeholder: string; groups: Record<G, string> };
type PhoneLanguageStrings = Omit<PhoneSearchStrings, "button" | "empty" | "placeholder" | "groups"> & {
  badger: PhoneProductStrings<"shows" | "movies" | "episodes">;
  parrot: PhoneProductStrings<"artists" | "albums" | "songs" | "genres" | "tags">;
  dodo: PhoneProductStrings<"books" | "authors" | "series">;
};

const PHONE_STRINGS: Record<ClientUiLanguage, PhoneLanguageStrings> = {
  en: {
    hint: "Results show as you type, from your whole library.",
    close: "Close search",
    clear: "Clear",
    more: "{{count}} more",
    badger: { placeholder: "Shows, movies, episodes", groups: { shows: "TV shows", movies: "Movies", episodes: "Episodes" } },
    parrot: { placeholder: "Artists, albums, songs, genres, tags", groups: { artists: "Artists", albums: "Albums", songs: "Songs", genres: "Genres", tags: "Tags" } },
    dodo: { placeholder: "Books, authors, series", groups: { books: "Books", authors: "Authors", series: "Series" } },
  },
  fr: {
    hint: "Les résultats s'affichent pendant la frappe, dans toute votre bibliothèque.",
    close: "Fermer la recherche",
    clear: "Effacer",
    more: "{{count}} autres",
    badger: { placeholder: "Séries, films, épisodes", groups: { shows: "Séries TV", movies: "Films", episodes: "Épisodes" } },
    parrot: { placeholder: "Artistes, albums, titres, genres, tags", groups: { artists: "Artistes", albums: "Albums", songs: "Titres", genres: "Genres", tags: "Tags" } },
    dodo: { placeholder: "Livres, auteurs, séries", groups: { books: "Livres", authors: "Auteurs", series: "Séries" } },
  },
  nl: {
    hint: "Resultaten verschijnen terwijl je typt, uit je hele bibliotheek.",
    close: "Zoeken sluiten",
    clear: "Wissen",
    more: "nog {{count}}",
    badger: { placeholder: "Series, films, afleveringen", groups: { shows: "Series", movies: "Films", episodes: "Afleveringen" } },
    parrot: { placeholder: "Artiesten, albums, nummers, genres, tags", groups: { artists: "Artiesten", albums: "Albums", songs: "Nummers", genres: "Genres", tags: "Tags" } },
    dodo: { placeholder: "Boeken, auteurs, series", groups: { books: "Boeken", authors: "Auteurs", series: "Series" } },
  },
  de: {
    hint: "Ergebnisse erscheinen beim Tippen, aus deiner ganzen Bibliothek.",
    close: "Suche schließen",
    clear: "Löschen",
    more: "{{count}} weitere",
    badger: { placeholder: "Serien, Filme, Folgen", groups: { shows: "Serien", movies: "Filme", episodes: "Folgen" } },
    parrot: { placeholder: "Künstler, Alben, Titel, Genres, Tags", groups: { artists: "Künstler", albums: "Alben", songs: "Titel", genres: "Genres", tags: "Tags" } },
    dodo: { placeholder: "Bücher, Autoren, Reihen", groups: { books: "Bücher", authors: "Autoren", series: "Reihen" } },
  },
  es: {
    hint: "Los resultados aparecen mientras escribes, de toda tu biblioteca.",
    close: "Cerrar la búsqueda",
    clear: "Borrar",
    more: "{{count}} más",
    badger: { placeholder: "Series, películas, episodios", groups: { shows: "Series", movies: "Películas", episodes: "Episodios" } },
    parrot: { placeholder: "Artistas, álbumes, canciones, géneros, etiquetas", groups: { artists: "Artistas", albums: "Álbumes", songs: "Canciones", genres: "Géneros", tags: "Etiquetas" } },
    dodo: { placeholder: "Libros, autores, series", groups: { books: "Libros", authors: "Autores", series: "Series" } },
  },
};

/** The phone search's words for `product` in `language` (any code outside the five falls back to English). */
export const phoneSearchStrings = (product: SearchPaletteProduct, language: string | undefined): PhoneSearchStrings => {
  const lang = languageOf(language);
  const palette = STRINGS[lang];
  const { badger, parrot, dodo, ...shared } = PHONE_STRINGS[lang];
  const words: PhoneProductStrings<string> = { badger, parrot, dodo }[product];
  return { ...shared, button: palette.title, empty: palette.empty, placeholder: words.placeholder, groups: words.groups };
};
