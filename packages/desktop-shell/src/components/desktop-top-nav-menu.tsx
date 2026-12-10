import type { ReactNode, RefObject } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@space/ui";
import { ProfileMenuItems, useProfilesSnapshot, type ProfileMenuProps } from "@space/ui/profiles";
import { desktopTopNavDisabledClassName, desktopTopNavItemBaseClassName } from "./desktop-top-nav-styles";

/** One row of the burger's sheet: a tab (Home, Library, Playlists) or one of the bar's icon actions. */
export type DesktopTopNavMenuEntry = {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  /** The page of the moment: its row takes the selected tab's look. */
  active?: boolean;
  /** Greyed out and inert, as an empty library's Library and Playlists (UX-LIBTAB-01). */
  disabled?: boolean;
  /** A count beside the label (the unread notifications). */
  badge?: string | null;
  testId?: string;
};

export type DesktopTopNavMenuProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The burger, which gets the focus back when the sheet closes (the sheet has no trigger of its own). */
  triggerRef: RefObject<HTMLButtonElement | null>;
  logoSrc: string;
  title: string;
  /** "App navigation": the sheet's heading under the app's name, and its accessible title. */
  navLabel: string;
  /** "Open menu": the sheet's accessible description. */
  description: string;
  nav: DesktopTopNavMenuEntry[];
  actions: DesktopTopNavMenuEntry[];
  /** The avatar menu's entries (every profile, Add, Manage, Sign out) and their accessible name. */
  profileMenu?: ProfileMenuProps;
  profilesLabel?: (current: string) => string;
};

const log = (event: string, data: Record<string, unknown>) => console.info(`desktop-shell.top-nav.menu.${event}`, JSON.stringify(data));

const rowClassName = (entry: DesktopTopNavMenuEntry) =>
  [
    desktopTopNavItemBaseClassName,
    "w-full justify-start",
    entry.disabled ? desktopTopNavDisabledClassName : entry.active ? "bg-[#161b22] text-white [&_svg]:text-primary" : "text-[#8b949e] hover:bg-[#161b22] hover:text-white",
  ].join(" ");

/**
 * The narrow window's menu (UX-TOP-04): once the top bar has no room left even for its icons, its burger opens this
 * sheet on the right with everything the bar held — the tabs (greyed as in the bar), then search, add, jobs,
 * notifications and settings, then the avatar menu's entries. A pick closes the sheet before it acts, so a panel it
 * opens (search, jobs, notifications) is not under the sheet. Badger and Parrot both use it.
 */
export function DesktopTopNavMenu({
  open,
  onOpenChange,
  triggerRef,
  logoSrc,
  title,
  navLabel,
  description,
  nav,
  actions,
  profileMenu,
  profilesLabel,
}: DesktopTopNavMenuProps) {
  const pick = (entry: DesktopTopNavMenuEntry) => {
    log("picked", { id: entry.id });
    onOpenChange(false);
    entry.onSelect();
  };
  const row = (entry: DesktopTopNavMenuEntry) => (
    <button
      key={entry.id}
      type="button"
      className={rowClassName(entry)}
      disabled={entry.disabled}
      aria-current={entry.active ? "page" : undefined}
      data-testid={entry.testId}
      onClick={() => pick(entry)}
    >
      <span aria-hidden className="grid size-4 place-items-center [&_svg]:size-4">
        {entry.icon}
      </span>
      {entry.label}
      {entry.badge ? (
        <span className="ml-auto inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-black text-primary-foreground">{entry.badge}</span>
      ) : null}
    </button>
  );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        // Scrolls on a short window: five profiles and their entries are taller than a 600 px window.
        // Thin dark scrollbar, so it doesn't show Chromium's light-grey default on the dark sheet.
        className="w-[320px] sm:w-[360px] overflow-y-auto [scrollbar-color:#30363d_transparent] [scrollbar-width:thin] bg-[#0d1117] text-white"
        data-testid="top-nav-menu"
        // No SheetTrigger here (the burger lives in the bar), so hand focus back to it when the sheet closes.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{navLabel}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="flex items-center gap-3 pb-6">
          <img className="h-[45px] w-[45px]" src={logoSrc} alt={title} />
          <div>
            <div className="font-semibold leading-tight">{title}</div>
            <div className="text-sm text-[#8b949e]">{navLabel}</div>
          </div>
        </div>
        <nav aria-label={navLabel} className="grid gap-1">
          {nav.map(row)}
        </nav>
        {actions.length > 0 ? (
          <>
            <div className="my-4 h-px bg-[#30363d]" />
            <div className="grid gap-1">{actions.map(row)}</div>
          </>
        ) : null}
        {profileMenu ? (
          <>
            <div className="my-4 h-px bg-[#30363d]" />
            <MenuProfiles profileMenu={profileMenu} label={profilesLabel} onPicked={() => onOpenChange(false)} />
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function MenuProfiles({ profileMenu, label, onPicked }: { profileMenu: ProfileMenuProps; label?: (current: string) => string; onPicked: () => void }) {
  const snapshot = useProfilesSnapshot(profileMenu.store);
  const current = snapshot.profiles.find((p) => p.id === snapshot.activeId)?.name ?? "";
  // px-2 lines the entries up with the rows above; the separator steps back out so it is as wide and as dark as the divider above.
  return (
    <div role="menu" aria-label={label?.(current)} data-testid="top-nav-mobile-profiles" className="grid gap-0.5 px-2 [&>[role=separator]]:-mx-2 [&>[role=separator]]:bg-[#30363d]">
      <ProfileMenuItems {...profileMenu} onPicked={onPicked} testIdPrefix="top-nav-mobile-profile" />
    </div>
  );
}

