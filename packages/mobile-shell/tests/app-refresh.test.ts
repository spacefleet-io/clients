/**
 * @test-id PARROT-APP-REFRESH-001
 * @level unit
 * @req PAR-REFRESH-01
 * @why The phone's one manual refresh reads the library, the profiles and the account at once; one part failing
 *   (offline, a slow server) must never stop the others or leave the pull's spinner turning.
 */
import { describe, expect, it, vi } from "vitest";
import { runAppRefresh } from "../src/phone-app/refresh";

describe("the phone's manual refresh of the whole app", () => {
  it("@req PAR-REFRESH-01[parrot] runs every part at once, logs each, and a failing part neither stops the others nor throws", async () => {
    const order: string[] = [];
    let releaseLibrary!: () => void;
    const library = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseLibrary = () => {
            order.push("library");
            resolve();
          };
        }),
    );
    const profiles = vi.fn(async () => {
      order.push("profiles");
      throw new Error("offline");
    });
    const account = vi.fn(async () => {
      order.push("account");
    });
    const log = vi.fn();

    const done = runAppRefresh(
      [
        { name: "library", run: library },
        { name: "profiles", run: profiles },
        { name: "account", run: account },
      ],
      log,
    );
    await Promise.resolve();
    expect(profiles, "started without waiting for the library").toHaveBeenCalled();
    expect(account).toHaveBeenCalled();
    releaseLibrary();
    const outcomes = await done;
    console.info("[app-refresh:outcomes]", JSON.stringify(outcomes.map(({ name, ok, error }) => ({ name, ok, error }))));
    console.info("[app-refresh:log]", JSON.stringify(log.mock.calls.map(([event]) => event)));

    expect(order).toEqual(["profiles", "account", "library"]);
    expect(outcomes.map(({ name, ok, error }) => ({ name, ok, error }))).toEqual([
      { name: "library", ok: true, error: undefined },
      { name: "profiles", ok: false, error: "offline" },
      { name: "account", ok: true, error: undefined },
    ]);
    expect(log).toHaveBeenCalledWith("app_refresh.start", { parts: "library,profiles,account" });
    expect(log).toHaveBeenCalledWith("app_refresh.done", expect.objectContaining({ failed: "profiles" }));
    expect(log.mock.calls.filter(([event]) => event === "app_refresh.part")).toHaveLength(3);
  });

  it("signed out (no parts) ends at once", async () => {
    const log = vi.fn();
    await expect(runAppRefresh([], log)).resolves.toEqual([]);
    expect(log).toHaveBeenLastCalledWith("app_refresh.done", expect.objectContaining({ failed: "" }));
  });
});
