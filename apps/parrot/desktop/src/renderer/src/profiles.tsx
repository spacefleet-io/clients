/**
 * Parrot desktop's profiles (ACCT-PROF-01, ACCT-PROF-02, ACCT-PROF-05): the shared store (`@space/shared/profileStore`),
 * the shared manager and avatar menu (`@space/ui/profiles`), as in Badger and on Parrot's phone (REL-FAM-02). The
 * session token stays in main: the store's API calls go over IPC (`window.parrot.*Profile*`) and a refusal comes back
 * as its status and code, rethrown here as the `ApiError` the store maps (`profile_limit` at the plan's limit,
 * `last_profile` for the only one). Playback on this computer names the account's main profile (STOR-BW-11); the
 * profile picked in the top bar's menu (UX-TOP-02) is the one whose playlists, Liked songs, tags and fields the library
 * shows (ACCT-SQUAD-02, main reads them under its `p:<pid>:` prefix), and deleting a profile moves or wipes those in
 * the library (ACCT-PROF-02). With no "Who's listening?" on this computer, the main profile is the current one until
 * another is picked.
 * The menu, the Settings section and the main-profile rule are Parrot's shared ones in `@space/ui/profiles`, as on the
 * web player (#3350 S32).
 */
import { useEffect, useState, type ReactNode } from "react";
import { ApiError } from "@space/shared/api";
import type { ApiProfile } from "@space/shared/profiles";
import { createProfileStore, localStorageProfileStorage, type ProfileLibraryMoves, type ProfileStore } from "@space/shared/profileStore";
import { profilesTranslator } from "@space/shared/profileTexts";
import { useMainProfileWhenUnchosen, useParrotCurrentProfile } from "@space/ui/profiles";
import { MASCOT_GLOW } from "@space/ui/floating-mascot";
import { ProfileSetupStep, UpdateFeaturesHost, needsProfileSetupStep, saveProfileSetup } from "@space/desktop-shell/profile-setup";
import mascotUrl from "@space/parrot-core/mascot.webp";
import type { ParrotBridge, ParrotLanguage, ParrotProfileLibraryMove, ParrotProfilesResult } from "../../shared/ipc";
import type { Translate } from "./i18n";

/** What the profiles need from `window.parrot`: main's calls with the session token, and the library it holds. */
export type ParrotProfilesBridge = Pick<
  ParrotBridge,
  "listProfiles" | "createProfile" | "updateProfile" | "deleteProfile" | "setViewingProfile" | "profileLibraryMove"
>;

/** The profile screens' log lines, `parrot.profiles.*`. */
export const profilesLog = (event: string, data: Record<string, unknown>) => console.info(`parrot.${event}`, JSON.stringify(data));

const answer = async <T,>(call: Promise<ParrotProfilesResult<T>>): Promise<T> => {
  const result = await call;
  if (result.ok) return result.value;
  if ("offline" in result) throw new TypeError("offline");
  throw new ApiError(result.status, { error: result.code });
};

/** ACCT-PROF-02: a profile's own playlists, Liked songs, tags and fields, moved or wiped by main in the library. */
export const parrotDesktopLibraryMoves = (bridge: Pick<ParrotBridge, "profileLibraryMove">): ProfileLibraryMoves => {
  const move = (what: ParrotProfileLibraryMove, profileId = "") => answer(bridge.profileLibraryMove(what, profileId));
  return {
    ensureReady: async () => void (await move("ready")),
    wipeProfileViewing: async (profileId) => void (await move("wipe", profileId)),
    promoteProfileToMain: async (profileId) => void (await move("promote", profileId)),
    healMainPromotion: async (mainId) => void (await move("heal", mainId)),
    listViewingProfileIds: () => move("list"),
  };
};

/** The store over main's profile calls and the window's localStorage; tests pass their own bridge. */
export const createParrotDesktopProfileStore = (bridge: ParrotProfilesBridge): ProfileStore => {
  const store = createProfileStore({
    storage: localStorageProfileStorage,
    // The token is main's; the store only needs one to be set (`startSession`).
    api: {
      list: () => answer(bridge.listProfiles()),
      create: (_token, body) => answer(bridge.createProfile(body)),
      update: (_token, id, body) => answer(bridge.updateProfile(id, body)),
      remove: (_token, id) => answer(bridge.deleteProfile(id)),
    },
    applyScope: (profile) => {
      profilesLog("profiles.scope", { profileId: profile?.id ?? null, isMain: profile?.isMain ?? null });
      void bridge.setViewingProfile(profile ? { id: profile.id, isMain: profile.isMain } : null);
    },
    log: profilesLog,
  });
  store.attachLibrary(parrotDesktopLibraryMoves(bridge));
  return store;
};

/**
 * The signed-in window's one profile store, shared by the top bar's avatar menu and Settings ▸ Account ▸ Profiles, so
 * a change in one shows at once in the other. This computer never asks "Who's listening?": when the store would ask
 * (several profiles, none kept), the main profile becomes the current one. No bridge (a browser preview) → no store:
 * the token that asks for the profiles lives in main.
 */
export const useParrotDesktopProfileStore = (userId: string, bridge: ParrotProfilesBridge | null): ProfileStore | null => {
  const [store] = useState(() => (bridge ? createParrotDesktopProfileStore(bridge) : null));
  useEffect(() => {
    if (!store) return;
    void store.startSession({ userId, token: "main", askEveryStart: false });
  }, [store, userId]);
  useMainProfileWhenUnchosen(store, profilesLog);
  return store;
};

/** Setup's page around a profile screen: the card centred below the window's top-right controls. */
const ParrotSetupFrame = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-screen items-center justify-center p-8 pt-32">{children}</div>
);

/**
 * UX-SETUP-10: "Your profile" for `profile`, numbered (`progress`) in the first setup, alone otherwise. Next saves the
 * name, the avatar and `features.avatars = "set"` in one PATCH, then calls `onDone`.
 */
export function ParrotProfileSetupStep({
  store,
  profile,
  language,
  t,
  progress,
  onBack,
  onSaving,
  onDone,
}: {
  store: ProfileStore;
  profile: ApiProfile;
  language: ParrotLanguage;
  t: Translate;
  progress?: { current: number; total: number };
  onBack?: () => void;
  /** Called before the save: the saved profile no longer owes the step, so a counted run must keep counting it. */
  onSaving?: () => void;
  onDone: () => void | Promise<void>;
}) {
  return (
    <ProfileSetupStep
      profile={profile}
      t={profilesTranslator(language, { listening: true })}
      progress={
        progress
          ? { ...progress, label: t("stepOf", { n: progress.current, m: progress.total }), testId: "setup-progress" }
          : undefined
      }
      backLabel={t("back")}
      nextLabel={progress && progress.current === progress.total ? t("finish") : t("next")}
      mascotSrc={mascotUrl}
      mascotGlowClassName={MASCOT_GLOW.parrot}
      log={profilesLog}
      onBack={onBack}
      onNext={async (answer) => {
        onSaving?.();
        await saveProfileSetup(store, profile.id, answer);
        profilesLog("profiles.setup.saved", { profileId: profile.id, avatarId: answer.avatarId, step: progress?.current ?? null });
        await onDone();
      }}
    />
  );
}

/**
 * In the library (UX-SETUP-10, UX-UPDATE-01): a profile still owing "Your profile" (made since the avatars, e.g. added
 * and picked later) sees it alone, over the library; a profile from before an update's feature sees its "New in this
 * update" window, whose button opens the same screen.
 */
export function ParrotProfileSetupOverlays({ store, language, t }: { store: ProfileStore; language: ParrotLanguage; t: Translate }) {
  const { profile } = useParrotCurrentProfile(store);
  const [answeredFor, setAnsweredFor] = useState<string | null>(null);
  // SF_PROFILE_SETUP=off: test harnesses keep both screens off the library.
  if (window.parrot?.profileSetupOff === true) return null;
  if (profile && answeredFor !== profile.id && needsProfileSetupStep(profile)) {
    return (
      <div className="fixed inset-0 z-[70] overflow-y-auto bg-background" data-testid="profile-setup-alone">
        <ParrotSetupFrame>
          <ParrotProfileSetupStep store={store} profile={profile} language={language} t={t} onDone={() => setAnsweredFor(profile.id)} />
        </ParrotSetupFrame>
      </div>
    );
  }
  return (
    <UpdateFeaturesHost
      profile={profile}
      store={store}
      t={profilesTranslator(language, { listening: true })}
      log={profilesLog}
      backLabel={t("back")}
      nextLabel={t("next")}
      mascotSrc={mascotUrl}
      mascotGlowClassName={MASCOT_GLOW.parrot}
      frame={(screen) => <ParrotSetupFrame>{screen}</ParrotSetupFrame>}
    />
  );
}
