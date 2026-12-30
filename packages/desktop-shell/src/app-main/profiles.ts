import { ApiError, createProfile, deleteProfile, listProfiles, updateProfile } from "@space/shared/api";
import { isAppFeatureId, isAppFeatureState, type ProfileFeatures } from "@space/shared/appFeatures";
import { isProfileAvatarId, type ProfileAvatarId } from "@space/shared/profileAvatars";
import type { IpcHandler } from "../account-main/signInIpc";
import { createFailRead } from "../failRead";
import type { ProfileCallResult } from "../start/state";

export type ProfilesChannels = Record<"listProfiles" | "createProfile" | "updateProfile" | "deleteProfile", string>;

export type ProfilesIpcDeps = {
  token: () => string | null;
  /** A profile was deleted: the next oldest may be the main one now. */
  onDeleted: () => void;
  log: (line: string) => void;
  fail: (line: string) => void;
};

/** A text sent by the window; anything else is empty. */
export const profileText = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * A renderer's profile body, checked field by field; the API validates the values (ACCT-PROF-05). `features` carries
 * the add form's and the "Your profile" step's `{avatars: "set"}` and the update window's "later" (UX-SETUP-10,
 * UX-UPDATE-01); unknown ids and states are dropped here.
 */
const profileBody = (value: unknown): { name?: string; avatarId?: ProfileAvatarId; features?: ProfileFeatures } => {
  const input =
    typeof value === "object" && value !== null ? (value as { name?: unknown; avatarId?: unknown; features?: unknown }) : {};
  const features =
    typeof input.features === "object" && input.features !== null
      ? (Object.fromEntries(
          Object.entries(input.features).filter(([id, state]) => isAppFeatureId(id) && isAppFeatureState(state))
        ) as ProfileFeatures)
      : null;
  return {
    ...(typeof input.name === "string" ? { name: input.name } : {}),
    ...(isProfileAvatarId(input.avatarId) ? { avatarId: input.avatarId } : {}),
    ...(features && Object.keys(features).length > 0 ? { features } : {}),
  };
};

/** The account's profiles (ACCT-PROF-01, ACCT-PROF-02), read and changed by main with the session token. */
export const registerProfilesIpc = (ipc: IpcHandler, channels: ProfilesChannels, deps: ProfilesIpcDeps): void => {
  const { log, fail } = deps;
  const failRead = createFailRead({ log, fail });
  /**
   * The API's status and code travel back as data (an Error thrown across IPC would lose them) so the window's shared
   * store maps `profile_limit` / `last_profile` the same way in every app; a network failure comes back as `offline`.
   */
  const callProfiles = async <T>(name: string, call: (token: string) => Promise<T>): Promise<ProfileCallResult<T>> => {
    const token = deps.token();
    if (!token) return { ok: false, status: 401, code: "auth_required" };
    try {
      const value = await call(token);
      log(`[profiles] ${name} ok`);
      return { ok: true, value };
    } catch (error) {
      if (error instanceof ApiError) {
        fail(`[profiles] ${name} refused: ${error.status} ${error.payload.error ?? "request_failed"}`);
        return { ok: false, status: error.status, code: error.payload.error ?? "request_failed" };
      }
      failRead(`[profiles] ${name} failed`, error);
      return { ok: false, offline: true };
    }
  };

  ipc.handle(channels.listProfiles, () => callProfiles("list", listProfiles));
  ipc.handle(channels.createProfile, (_event: unknown, body: unknown) =>
    callProfiles("create", (token) => createProfile(token, { name: "", ...profileBody(body) })),
  );
  ipc.handle(channels.updateProfile, (_event: unknown, id: unknown, body: unknown) =>
    callProfiles("update", (token) => updateProfile(token, profileText(id), profileBody(body))),
  );
  ipc.handle(channels.deleteProfile, async (_event: unknown, id: unknown) => {
    const result = await callProfiles("delete", (token) => deleteProfile(token, profileText(id)));
    if (result.ok) deps.onDeleted();
    return result;
  });
};
