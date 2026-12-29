/**
 * The desktop apps' profiles (ACCT-PROF-01, ACCT-PROF-02, ACCT-PROF-05): the shared store (`@space/shared/profileStore`),
 * the shared manager and avatar menu (`@space/ui/profiles`), as in Badger and on the phones (REL-FAM-02). The session
 * token stays in main: the store's API calls go over the app's bridge and a refusal comes back as its status and code,
 * rethrown here as the `ApiError` the store maps (`profile_limit` at the plan's limit, `last_profile` for the only
 * one). The profile picked in the top bar's menu (UX-TOP-02) is the one whose own rows the library shows
 * (ACCT-SQUAD-02), and deleting a profile moves or wipes those in the library (ACCT-PROF-02): main does both. With no
 * "Who is it?" question on this computer, the main profile is the current one until another is picked.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError } from "@space/shared/api";
import type { ApiProfile } from "@space/shared/profiles";
import { createProfileStore, localStorageProfileStorage, type ProfileLibraryMoves, type ProfileStore } from "@space/shared/profileStore";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { useMainProfileWhenUnchosen, useParrotCurrentProfile } from "@space/ui/profiles";
import { ProfileSetupStep, UpdateFeaturesHost, needsProfileSetupStep, saveProfileSetup } from "../profile-setup";
import type { StartApp } from "./app";
import type { DesktopProfilesBridge, ProfileCallResult, ProfileLibraryMove } from "./state";
import type { StartTranslate } from "./strings";

/** The profile screens' log lines, `<app>.profiles.*`. */
export const profilesLog = (appId: StartApp["id"]) => (event: string, data: Record<string, unknown>) => console.info(`${appId}.${event}`, JSON.stringify(data));

const answer = async <T,>(call: Promise<ProfileCallResult<T>>): Promise<T> => {
  const result = await call;
  if (result.ok) return result.value;
  if ("offline" in result) throw new TypeError("offline");
  throw new ApiError(result.status, { error: result.code });
};

/** ACCT-PROF-02: a profile's own rows, moved or wiped by main in the library. */
export const desktopLibraryMoves = (bridge: Pick<DesktopProfilesBridge, "profileLibraryMove">): ProfileLibraryMoves => {
  const move = (what: ProfileLibraryMove, profileId = "") => answer(bridge.profileLibraryMove(what, profileId));
  return {
    ensureReady: async () => void (await move("ready")),
    wipeProfileViewing: async (profileId) => void (await move("wipe", profileId)),
    promoteProfileToMain: async (profileId) => void (await move("promote", profileId)),
    healMainPromotion: async (mainId) => void (await move("heal", mainId)),
    listViewingProfileIds: () => move("list"),
  };
};

/** The store over main's profile calls and the window's localStorage; tests pass their own bridge. */
export const createDesktopProfileStore = (appId: StartApp["id"], bridge: DesktopProfilesBridge): ProfileStore => {
  const log = profilesLog(appId);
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
      log("profiles.scope", { profileId: profile?.id ?? null, isMain: profile?.isMain ?? null });
      void bridge.setViewingProfile(profile ? { id: profile.id, isMain: profile.isMain } : null);
    },
    log,
  });
  store.attachLibrary(desktopLibraryMoves(bridge));
  return store;
};

/**
 * The signed-in window's one profile store, shared by the top bar's avatar menu and Settings ▸ Account ▸ Profiles, so
 * a change in one shows at once in the other. This computer never asks who it is: when the store would ask
 * (several profiles, none kept), the main profile becomes the current one. No bridge (a browser preview) → no store:
 * the token that asks for the profiles lives in main.
 */
export const useDesktopProfileStore = (appId: StartApp["id"], userId: string, bridge: DesktopProfilesBridge | null): ProfileStore | null => {
  const [store] = useState(() => (bridge ? createDesktopProfileStore(appId, bridge) : null));
  useEffect(() => {
    if (!store) return;
    void store.startSession({ userId, token: "main", askEveryStart: false });
  }, [store, userId]);
  useMainProfileWhenUnchosen(store, useMemo(() => profilesLog(appId), [appId]));
  return store;
};

/** Setup's page around a profile screen: the card centred below the window's top-right controls. */
const SetupFrame = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-screen items-center justify-center p-8 pt-32">{children}</div>
);

/**
 * UX-SETUP-10: "Your profile" for `profile`, numbered (`progress`) in the first setup, alone otherwise. Next saves the
 * name, the avatar and `features.avatars = "set"` in one PATCH, then calls `onDone`.
 */
export function OwnProfileStep({
  app,
  store,
  profile,
  language,
  t,
  progress,
  onBack,
  onSaving,
  onDone,
}: {
  app: StartApp;
  store: ProfileStore;
  profile: ApiProfile;
  language: ClientUiLanguage;
  t: StartTranslate;
  progress?: { current: number; total: number };
  onBack?: () => void;
  /** Called before the save: the saved profile no longer owes the step, so a counted run must keep counting it. */
  onSaving?: () => void;
  onDone: () => void | Promise<void>;
}) {
  const log = useMemo(() => profilesLog(app.id), [app]);
  return (
    <ProfileSetupStep
      profile={profile}
      t={app.profilesText(language)}
      progress={
        progress
          ? { ...progress, label: t("stepOf", { n: progress.current, m: progress.total }), testId: "setup-progress" }
          : undefined
      }
      backLabel={t("back")}
      nextLabel={progress && progress.current === progress.total ? t("finish") : t("next")}
      mascotSrc={app.mascotSrc}
      mascotGlowClassName={app.mascotGlowClassName}
      log={log}
      onBack={onBack}
      onNext={async (answer) => {
        onSaving?.();
        await saveProfileSetup(store, profile.id, answer);
        log("profiles.setup.saved", { profileId: profile.id, avatarId: answer.avatarId, step: progress?.current ?? null });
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
export function ProfileSetupOverlays({ app, store, language, t }: { app: StartApp; store: ProfileStore; language: ClientUiLanguage; t: StartTranslate }) {
  const { profile } = useParrotCurrentProfile(store);
  const log = useMemo(() => profilesLog(app.id), [app]);
  const [answeredFor, setAnsweredFor] = useState<string | null>(null);
  // SF_PROFILE_SETUP=off: test harnesses keep both screens off the library.
  if (app.bridge()?.profileSetupOff === true) return null;
  if (profile && answeredFor !== profile.id && needsProfileSetupStep(profile)) {
    return (
      <div className="fixed inset-0 z-[70] overflow-y-auto bg-background" data-testid="profile-setup-alone">
        <SetupFrame>
          <OwnProfileStep app={app} store={store} profile={profile} language={language} t={t} onDone={() => setAnsweredFor(profile.id)} />
        </SetupFrame>
      </div>
    );
  }
  return (
    <UpdateFeaturesHost
      profile={profile}
      store={store}
      t={app.profilesText(language)}
      log={log}
      backLabel={t("back")}
      nextLabel={t("next")}
      mascotSrc={app.mascotSrc}
      mascotGlowClassName={app.mascotGlowClassName}
      frame={(screen) => <SetupFrame>{screen}</SetupFrame>}
    />
  );
}
