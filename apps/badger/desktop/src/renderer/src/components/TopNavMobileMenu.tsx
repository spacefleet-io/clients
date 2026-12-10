import type { ReactNode, RefObject } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Bell, FlaskConical, House, LibraryBig, ListMusic, Settings } from "lucide-react";
import { badgerTopBarIcons } from "@space/ui/badger";
import { DesktopTopNavMenu, type DesktopTopNavMenuEntry } from "@space/desktop-shell/components";
import type { ProfileMenuProps } from "@space/ui/profiles";
import { useIngestion } from "@/lib/ingestionContext";
import { OPEN_JOBS_EVENT } from "@/lib/skipCatchUp";
import { OPEN_NOTIFICATIONS_EVENT, OPEN_SEARCH_EVENT } from "@/lib/topNavEvents";

// The narrow window's menu. TopNav renders its burger eagerly and lazy-loads this component on the first open, so the
// Sheet primitives stay out of the TopNav chunk (issue #25: TopNav sat at 44.75 of its 45 KiB budget).
// UX-TOP-04: once only the burger fits, the sheet holds everything the bar held — the tabs, Search, Add, Jobs,
// Notifications, Settings — then the avatar menu's entries (UX-TOP-01: every profile, Add, Manage, Sign out).
export default function TopNavMobileMenu({
  open,
  onOpenChange,
  hasMedia,
  iconSrc,
  profileMenu,
  triggerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hasMedia: boolean;
  iconSrc: string;
  profileMenu: ProfileMenuProps;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { openIngestion } = useIngestion();
  const icon = "h-4 w-4";
  const tab = (id: string, to: string, label: string, glyph: ReactNode, needsMedia: boolean): DesktopTopNavMenuEntry => ({
    id,
    label,
    icon: glyph,
    // UX-LIBTAB-01: while the library is empty, Library and Playlists are greyed out and open nothing.
    disabled: needsMedia && !hasMedia,
    active: pathname === to || pathname.startsWith(`${to}/`),
    onSelect: () => navigate(to),
    testId: `top-nav-menu-${id}`,
  });
  const action = (id: string, label: string, glyph: ReactNode, onSelect: () => void): DesktopTopNavMenuEntry => ({
    id,
    label,
    icon: glyph,
    onSelect,
    testId: `top-nav-menu-${id}`,
  });
  return (
    <DesktopTopNavMenu
      open={open}
      onOpenChange={onOpenChange}
      triggerRef={triggerRef}
      logoSrc={iconSrc}
      title={t("brand.app")}
      navLabel={t("nav.appNav")}
      description={t("nav.openMenu")}
      nav={[
        tab("home", "/home", t("nav.dashboard"), <House className={icon} />, false),
        tab("library", "/media-library", t("nav.library"), <LibraryBig className={icon} />, true),
        tab("playlists", "/playlists", t("nav.playlists"), <ListMusic className={icon} />, true),
      ]}
      actions={[
        action("search", t("nav.search"), badgerTopBarIcons.search, () => window.dispatchEvent(new Event(OPEN_SEARCH_EVENT))),
        action("add", t("nav.addMedia"), badgerTopBarIcons.add, () => openIngestion()),
        action("jobs", t("nav.jobs.title"), <FlaskConical className={icon} />, () => window.dispatchEvent(new CustomEvent(OPEN_JOBS_EVENT))),
        action("notifications", t("notify.bell"), <Bell className={icon} />, () =>
          window.dispatchEvent(new Event(OPEN_NOTIFICATIONS_EVENT))
        ),
        action("settings", t("nav.settings"), <Settings className={icon} />, () => navigate("/settings")),
      ]}
      profileMenu={profileMenu}
      profilesLabel={(name) => t("profiles.menuA11y", { name })}
    />
  );
}
