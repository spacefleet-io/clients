import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BadgerIconButton, badgerTopBarIcons } from "@space/ui/badger";
import { useSearchPaletteShortcut } from "@space/ui";
import { BadgerSearchPalette } from "@space/ui/badger/search-palette";
import { useLibraryData } from "@/lib/libraryContext";
import { useTitleFacts } from "@/lib/useTitleFacts";
import { mediaDetailPath } from "@/lib/mediaDetailRoute";
import MediaImage from "@/components/MediaImage";
import { OPEN_SEARCH_EVENT } from "@/lib/topNavEvents";

/**
 * UX-SEARCH-01: the top bar's Search button and Ctrl+K / Cmd+K open the search palette over the current page;
 * Enter opens the title's page. Its own component so the top bar does not re-render on library changes.
 */
export default function TopNavSearch() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { media } = useLibraryData();
  const [open, setOpen] = useState(false);
  const openPalette = useCallback(() => setOpen(true), []);
  useSearchPaletteShortcut(openPalette);
  useEffect(() => {
    window.addEventListener(OPEN_SEARCH_EVENT, openPalette);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, openPalette);
  }, [openPalette]);
  const facts = useTitleFacts(open, media);
  const peopleOf = useCallback((id: string) => facts?.get(id)?.cast, [facts]);

  return (
    <>
      <BadgerIconButton label={t("nav.search")} icon={badgerTopBarIcons.search} onClick={openPalette} testId="top-nav-search" />
      <BadgerSearchPalette
        open={open}
        onOpenChange={setOpen}
        media={media}
        peopleOf={peopleOf}
        language={i18n.language}
        onOpenTitle={(id) => navigate(mediaDetailPath(id))}
        renderPoster={(path, title, id) => <MediaImage path={path} owner={id} alt={title} className="h-full w-full object-cover" />}
      />
    </>
  );
}
