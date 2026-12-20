import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import {
  Clapperboard,
  Cog,
  Cpu,
  Database,
  Download,
  Film,
  HardDrive,
  Info,
  LifeBuoy,
  MonitorSmartphone,
  Play,
  Plug,
  ShieldCheck,
  SlidersHorizontal,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import { SETTINGS_OPENS_ON, orderSettings, type SettingsCategory } from "@space/shared/settingsOrder";

export type SettingsSectionId =
  | "general"
  | "playback"
  | "trailers"
  | "downloads"
  | "offlineContent"
  | "transcoding"
  | "metadata"
  | "performance"
  | "account"
  | "profiles"
  | "security"
  | "devices"
  | "connectedTools"
  | "system"
  | "support"
  | "about";

export type SettingsGroupId = "player" | "library" | "account" | "system";

export interface SettingsSectionDef {
  id: SettingsSectionId;
  group: SettingsGroupId;
  /** Where the section sits in the common Settings order (UX-SET-04). */
  category: SettingsCategory;
  icon: LucideIcon;
  /** The lazily-loaded section body (renders panels only; the shell renders the header). */
  Component: LazyExoticComponent<ComponentType>;
}

export interface SettingsGroupDef {
  id: SettingsGroupId;
  sections: SettingsSectionId[];
}

const GeneralSection = lazy(() => import("./sections/GeneralSection"));
const PlaybackSection = lazy(() => import("./sections/PlaybackSection"));
const TrailersSection = lazy(() => import("./sections/TrailersSection"));
const DownloadsSection = lazy(() => import("./sections/DownloadsSection"));
const OfflineContentSection = lazy(() => import("./sections/OfflineContentSection"));
const TranscodingSection = lazy(() => import("./sections/TranscodingSection"));
const MetadataSection = lazy(() => import("./sections/MetadataSection"));
const PerformanceSection = lazy(() => import("./sections/PerformanceSection"));
const AccountSection = lazy(() => import("./sections/AccountSection"));
const ProfilesSection = lazy(() => import("./sections/ProfilesSection"));
const SecuritySection = lazy(() => import("./sections/SecuritySection"));
const DevicesSection = lazy(() => import("./sections/DevicesSection"));
const ConnectedToolsSection = lazy(() => import("./sections/ConnectedToolsSection"));
const SystemSection = lazy(() => import("./sections/SystemSection"));
const SupportSection = lazy(() => import("./sections/SupportSection"));
const AboutSection = lazy(() => import("./sections/AboutSection"));

/** UX-SET-04: listed by category in the common order; sections of one category keep this order. */
export const SETTINGS_SECTIONS: SettingsSectionDef[] = orderSettings<SettingsSectionDef>(
  [
    { id: "account", group: "account", category: "account", icon: User, Component: AccountSection },
    { id: "security", group: "account", category: "account", icon: ShieldCheck, Component: SecuritySection },
    { id: "devices", group: "account", category: "account", icon: MonitorSmartphone, Component: DevicesSection },
    { id: "connectedTools", group: "account", category: "account", icon: Plug, Component: ConnectedToolsSection },
    { id: "profiles", group: "account", category: "profiles", icon: Users, Component: ProfilesSection },
    { id: "playback", group: "player", category: "playback", icon: Play, Component: PlaybackSection },
    { id: "trailers", group: "player", category: "playback", icon: Clapperboard, Component: TrailersSection },
    { id: "downloads", group: "player", category: "downloads", icon: Download, Component: DownloadsSection },
    { id: "offlineContent", group: "player", category: "downloads", icon: HardDrive, Component: OfflineContentSection },
    { id: "transcoding", group: "library", category: "library", icon: Film, Component: TranscodingSection },
    { id: "metadata", group: "library", category: "library", icon: Database, Component: MetadataSection },
    { id: "performance", group: "library", category: "library", icon: Cpu, Component: PerformanceSection },
    { id: "general", group: "system", category: "language", icon: SlidersHorizontal, Component: GeneralSection },
    { id: "system", group: "system", category: "privacy", icon: Cog, Component: SystemSection },
    { id: "support", group: "system", category: "help", icon: LifeBuoy, Component: SupportSection },
    { id: "about", group: "system", category: "about", icon: Info, Component: AboutSection },
  ],
  (section) => section.category,
);

/** The rail's headings: each group is a run of sections in the common order, so the headings follow it too. */
export const SETTINGS_GROUPS: SettingsGroupDef[] = SETTINGS_SECTIONS.reduce<SettingsGroupDef[]>((groups, section) => {
  const last = groups[groups.length - 1];
  if (last?.id === section.group) last.sections.push(section.id);
  else groups.push({ id: section.group, sections: [section.id] });
  return groups;
}, []);

/** Settings opens on Account (UX-SET-04). */
export const DEFAULT_SECTION: SettingsSectionId = SETTINGS_OPENS_ON;

export const isSettingsSectionId = (value: unknown): value is SettingsSectionId =>
  typeof value === "string" && SETTINGS_SECTIONS.some((section) => section.id === value);

export const getSectionDef = (id: SettingsSectionId): SettingsSectionDef =>
  SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0];
