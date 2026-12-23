import { lazy, Suspense, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/auth";
import { useLibraryShell } from "@/lib/libraryContext";
import { useProfiles } from "@/lib/profileStore";
import { LoadingScreen } from "@/components/LoadingScreen";
import TitleLanguageGate from "./TitleLanguageGate";
import ProfileSetupGate, { ProfileUpdateWindows } from "./ProfileSetupGate";

// Shown once per start (and per switch), so it stays out of the eager AuthenticatedApp chunk (renderer chunk budget).
const WhoIsWatching = lazy(() => import("./WhoIsWatching"));

const Loading = () => {
  const { t } = useTranslation();
  return <LoadingScreen label={t("app.loading")} />;
};

/** The app's pages wait here for the library, after the pick; a library that failed to open lets them say so. */
const LibraryWait = ({ children }: { children: ReactNode }) => {
  const { loading, error } = useLibraryShell();
  return loading && !error ? <Loading /> : <>{children}</>;
};

/**
 * UX-PROF-01 / UX-PROF-02: the signed-in app opens only once a profile is chosen. "Who's watching?" covers everything
 * while the account has several profiles and none is picked yet (every start, or after "Switch profile"); an account
 * with one profile goes straight in. The question does not wait for the library, which opens behind it; whatever is
 * left of that wait shows after the pick. While the first list of this account is still on its way, nothing is shown. Right
 * after the pick, a new profile goes through "Your profile" (UX-SETUP-10), then a profile that must still answer "How
 * should titles appear?" (ACCT-PROF-03) is asked it; a profile from before an update's feature sees its "New in this
 * update" window over the app (UX-UPDATE-01).
 */
export default function ProfileGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const snapshot = useProfiles();
  const { homePartShown } = useLibraryShell();
  if (!user) return <>{children}</>;
  if (snapshot.userId !== user.id || snapshot.status !== "ready") return <Loading />;
  if (snapshot.needsChoice) {
    return (
      <Suspense fallback={<Loading />}>
        <WhoIsWatching />
      </Suspense>
    );
  }
  const profile = snapshot.profiles.find((candidate) => candidate.id === snapshot.activeId) ?? null;
  return (
    <ProfileSetupGate>
      <LibraryWait>
        <TitleLanguageGate>
          {children}
          {window.sf?.profileSetupOff === true || homePartShown ? null : <ProfileUpdateWindows profile={profile} />}
        </TitleLanguageGate>
      </LibraryWait>
    </ProfileSetupGate>
  );
}
