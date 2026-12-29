import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@space/ui";
import { ProfileAvatar, useProfilesSnapshot, type ProfilesScreenDeps } from "@space/ui/profiles";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { ProfileActionError, profileErrorKey, type ProfilesSnapshot } from "@space/shared/profileStore";
import { PROFILE_ERRORS } from "@space/shared/profiles";
import { profilesTranslator } from "@space/shared/profileTexts";
import { planCardsText } from "./plan-cards-strings";
import { storageUpgradeText } from "./storage-upgrade-strings";

export type PlanProfileDialogProps = Omit<ProfilesScreenDeps, "t"> & {
  language: ClientUiLanguage;
  testIdPrefix: string;
  /** Only the kept profile is left: sends the change to Free again. Still mounted afterwards = refused again. */
  onDone: () => Promise<void>;
  onCancel: () => void;
};

/**
 * The other profiles, in the order they go: the main one late, so no profile is made main only to be deleted, and the
 * one in use here last, so the app never stops to ask "Who's watching?" halfway.
 */
const deletionOrder = ({ profiles, activeId }: ProfilesSnapshot, keptId: string): string[] => {
  const rank = (profile: { id: string; isMain: boolean }) => (profile.id === activeId ? 2 : profile.isMain ? 1 : 0);
  return profiles
    .filter((profile) => profile.id !== keptId)
    .sort((a, b) => rank(a) - rank(b))
    .map((profile) => profile.id);
};

/** Free has one profile (ACCT-PROF-01): which one stays. The others are deleted once the user confirms, never before. */
export function PlanProfileDialog({ language, testIdPrefix, store, deleteProfile, log, onDone, onCancel }: PlanProfileDialogProps) {
  const text = planCardsText(language);
  const windowText = storageUpgradeText(language);
  const t = profilesTranslator(language);
  const snapshot = useProfilesSnapshot(store);
  const { profiles } = snapshot;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const kept =
    profiles.find((profile) => profile.id === pickedId) ??
    profiles.find((profile) => profile.id === snapshot.activeId) ??
    profiles.find((profile) => profile.isMain) ??
    null;
  const ready = snapshot.status === "ready";
  const shownError = errorKey ?? (ready && !kept ? profileErrorKey("offline") : null);

  // The API counted more profiles than allowed: this device's list may be older than that.
  useEffect(() => void store.refresh(), [store]);

  const confirm = async () => {
    if (!kept) return;
    // Only the profiles on screen: one added elsewhere since is asked about, never deleted unseen.
    const others = deletionOrder(snapshot, kept.id);
    log("profiles.free.confirmed", { keptId: kept.id, others });
    setWorking(true);
    setErrorKey(null);
    try {
      for (const profileId of others) {
        try {
          await deleteProfile(profileId);
        } catch (error) {
          if (!(error instanceof ProfileActionError) || error.code !== PROFILE_ERRORS.notFound) throw error;
          log("profiles.free.already_deleted", { profileId });
        }
      }
      await onDone();
    } catch (error) {
      const code = error instanceof ProfileActionError ? error.code : "unknown";
      log("profiles.free.failed", { code, error: String(error) });
      setErrorKey(profileErrorKey(code));
    }
    await store.refresh();
    setWorking(false);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !working && onCancel()}>
      <DialogContent overlayClassName="z-110" className="z-110 max-w-md" data-testid={`${testIdPrefix}-keep`}>
        <DialogHeader>
          <DialogTitle>{text("keepTitle")}</DialogTitle>
          <DialogDescription>{text("keepBody")}</DialogDescription>
        </DialogHeader>
        {ready ? (
          <div role="radiogroup" aria-label={text("keepTitle")} className="max-h-[40vh] space-y-2 overflow-y-auto p-0.5">
            {profiles.map((profile) => {
              const checked = profile.id === kept?.id;
              return (
                <label
                  key={profile.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring ${
                    checked ? "border-primary" : "border-input hover:bg-muted/50"
                  }`}
                >
                  <input
                    type="radio"
                    name={`${testIdPrefix}-keep`}
                    className="sr-only"
                    checked={checked}
                    disabled={working}
                    onChange={() => setPickedId(profile.id)}
                    data-testid={`${testIdPrefix}-keep-${profile.id}`}
                  />
                  <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border border-primary">
                    {checked ? <span className="size-2.5 rounded-full bg-primary" /> : null}
                  </span>
                  <ProfileAvatar profile={profile} size="sm" />
                  <span className="truncate text-sm font-medium text-foreground">{profile.name}</span>
                </label>
              );
            })}
          </div>
        ) : (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        )}
        {profiles.length > 1 ? (
          <p
            className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-foreground"
            data-testid={`${testIdPrefix}-keep-warning`}
          >
            {text("keepWarning")}
          </p>
        ) : null}
        {shownError ? (
          <p role="alert" className="text-sm text-destructive" data-testid={`${testIdPrefix}-keep-error`}>
            {t(shownError)}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="secondary" autoFocus disabled={working} onClick={onCancel} data-testid={`${testIdPrefix}-keep-cancel`}>
            {windowText("notNow")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={working || !ready || !kept}
            onClick={() => void confirm()}
            data-testid={`${testIdPrefix}-keep-confirm`}
          >
            {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {working ? windowText("working") : text(profiles.length > 1 ? "keepConfirm" : "backToFree")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
