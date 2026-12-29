// @vitest-environment jsdom
/**
 * Going back to Free with several profiles (ACCT-PROF-01): the shared "Which profile do you keep?" window, over the
 * real profile store with a fake API.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@space/shared/api";
import type { ApiProfile } from "@space/shared/profiles";
import { NO_LIBRARY_MOVES, createProfileStore } from "@space/shared/profileStore";
import { PlanProfileDialog } from "../src/components/plan-profile-dialog";

const SUITE = "plan-profile-dialog";
afterEach(cleanup);

const profile = (id: string, name: string, day: number, isMain = false) =>
  ({ id, name, avatar: 0, avatarId: "fox", isMain, features: {}, createdAt: `2026-01-0${day}T00:00:00.000Z` }) as unknown as ApiProfile;
const FAMILY = [profile("a", "Anna", 1, true), profile("b", "Ben", 2), profile("c", "Chloe", 3)];

const open = async ({ profiles = FAMILY, active = null as string | null, session = true, onDone = vi.fn(async () => undefined) } = {}) => {
  let server = [...profiles];
  const calls: string[] = [];
  const answer = () => {
    server = server.map((entry, index) => ({ ...entry, isMain: index === 0 }));
    return { profiles: server, maxProfiles: 5 };
  };
  const api = {
    list: vi.fn(async () => answer()),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(async (_token: string, id: string) => {
      calls.push(id);
      server = server.filter((entry) => entry.id !== id);
      return answer();
    }),
  };
  const saved = new Map<string, string>();
  const log = (event: string, data: Record<string, unknown>) => console.info(`[${SUITE}] ${event}`, JSON.stringify(data));
  const store = createProfileStore({
    storage: {
      getItem: async (key) => saved.get(key) ?? null,
      setItem: async (key, value) => void saved.set(key, value),
      removeItem: async (key) => void saved.delete(key),
    },
    api,
    applyScope: () => undefined,
    log,
  });
  if (session) await store.startSession({ userId: "u1", token: "tok", askEveryStart: true });
  if (active) await store.selectProfile(active);
  const onCancel = vi.fn();
  await act(async () => {
    render(
      <PlanProfileDialog
        language="en"
        testIdPrefix="p"
        store={store}
        deleteProfile={(id) => store.deleteProfile(id, NO_LIBRARY_MOVES)}
        log={log}
        onDone={onDone}
        onCancel={onCancel}
      />,
    );
  });
  return { api, calls, store, onDone, onCancel, addElsewhere: (entry: ApiProfile) => (server = [...server, entry]) };
};
const id = (name: string) => screen.getByTestId(`p-${name}`);
const radio = (profileId: string) => id(`keep-${profileId}`) as HTMLInputElement;
const confirm = () => id("keep-confirm") as HTMLButtonElement;
const press = (element: HTMLElement) => act(async () => void fireEvent.click(element));

describe("PlanProfileDialog", () => {
  it("@req ACCT-PROF-01 names every profile, warns about the others, and deletes nothing until the user confirms", async () => {
    const { calls, onDone, onCancel } = await open({ active: "b" });
    expect(["a", "b", "c"].map((key) => radio(key).closest("label")?.textContent)).toEqual(["Anna", "Ben", "Chloe"]);
    // The profile in use here is the one proposed.
    expect(radio("b").checked).toBe(true);
    expect(id("keep-warning").textContent).toContain("deleted right away, for good");
    await press(radio("c"));
    await press(id("keep-cancel"));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("deletes the others one by one, the main one late and the one in use last, then finishes", async () => {
    const { calls, onDone, store } = await open({ active: "b" });
    await press(radio("c"));
    await press(confirm());
    expect(calls).toEqual(["a", "b"]);
    expect(store.getSnapshot().profiles.map((entry) => entry.id)).toEqual(["c"]);
    expect(store.getSnapshot().needsChoice).toBe(false);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("proposes the main profile when none is in use", async () => {
    const { calls } = await open();
    expect(radio("a").checked).toBe(true);
    await press(confirm());
    expect([...calls].sort()).toEqual(["b", "c"]);
  });

  it("stays open with the reason when a delete is refused, and goes on from there", async () => {
    const { api, calls, onDone } = await open();
    api.remove.mockRejectedValueOnce(new TypeError("network"));
    await press(confirm());
    expect(id("keep-error").textContent).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    await press(confirm());
    expect(onDone).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("p-keep-error")).toBeNull();
  });

  it("does not stop on a profile already deleted elsewhere", async () => {
    const { api, onDone, store } = await open();
    api.remove.mockRejectedValueOnce(new ApiError(404, { error: "profile_not_found" }));
    await press(confirm());
    console.info(`[${SUITE}] gone elsewhere`, store.getSnapshot().profiles.map((entry) => entry.id), onDone.mock.calls.length);
    expect(api.remove).toHaveBeenCalledTimes(2);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("never deletes a profile added elsewhere after the list was shown: it is asked again", async () => {
    const { calls, addElsewhere } = await open();
    addElsewhere(profile("d", "Dan", 4));
    await press(confirm());
    expect([...calls].sort()).toEqual(["b", "c"]);
    // The plan change is refused again, so the window is still there, now with the new profile.
    await waitFor(() => expect(radio("d")).toBeTruthy());
    expect(confirm().disabled).toBe(false);
  });

  it("with one profile left there is nothing to delete", async () => {
    const { calls, onDone } = await open({ profiles: FAMILY.slice(0, 1) });
    expect(screen.queryByTestId("p-keep-warning")).toBeNull();
    await press(confirm());
    expect(calls).toEqual([]);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("cannot be confirmed before the profiles are known", async () => {
    await open({ session: false });
    expect(confirm().disabled).toBe(true);
  });
});
