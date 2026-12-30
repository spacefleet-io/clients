/**
 * PRIV-KEY-01, UX-KEY-01: one account key for every app, as a desktop app's main process keeps it. The account's API
 * answers are the only fakes; the key checks themselves are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLibraryMeta, getLibraryMetaForKeyStep } from "@space/shared/api";
import { createLibraryKeys } from "../../src/account-main";

vi.mock("@space/shared/api", async (original) => ({
  ...(await original<typeof import("@space/shared/api")>()),
  getLibraryMeta: vi.fn(),
  getLibraryMetaForKeyStep: vi.fn(),
}));

const KEY = Buffer.alloc(32, 7).toString("base64");
type Meta = Awaited<ReturnType<typeof getLibraryMeta>>;

const setup = (account: { probe?: string | null; opens?: boolean; library?: boolean; offline?: boolean; kept?: string | null }) => {
  const meta = async () => {
    if (account.offline) throw new Error("fetch failed");
    return { keyProbe: account.probe ?? null } as Meta;
  };
  vi.mocked(getLibraryMeta).mockImplementation(meta);
  vi.mocked(getLibraryMetaForKeyStep).mockImplementation(meta);
  const deps = {
    appIds: ["parrot", "badger"] as const,
    token: () => "session",
    keptKey: () => (account.kept === undefined ? KEY : account.kept),
    language: () => "en" as const,
    fetchSnapshot: vi.fn(async ({ appId }: { appId: string }) => {
      if (!account.library || appId !== "badger") return null;
      if (account.opens === false) throw new Error("DECRYPT_FAILED");
      return {};
    }),
    decryptProbe: vi.fn(async () => {
      if (account.opens === false) throw new Error("bad tag");
    }),
    claimAccount: vi.fn(async () => undefined),
    keepKey: vi.fn(async () => undefined),
    forgetKeyHere: vi.fn(async () => undefined),
    log: (line: string) => console.info(line),
    fail: (line: string) => console.info(line),
  };
  return { deps, keys: createLibraryKeys(deps) };
};

beforeEach(() => vi.clearAllMocks());

describe("@req PRIV-KEY-01 createLibraryKeys", () => {
  it("keeps a key that opens the account's probe, spaces from a paste removed", async () => {
    const { deps, keys } = setup({ probe: "probe" });
    expect(await keys.check(` ${KEY.slice(0, 10)} ${KEY.slice(10)}\n`)).toEqual({ ok: true });
    expect(deps.keepKey).toHaveBeenCalledWith(KEY);
    expect(deps.claimAccount).not.toHaveBeenCalled();
  });

  it("keeps nothing and claims nothing with a wrong key, whether a probe or another app's library refuses it", async () => {
    for (const account of [{ probe: "probe", opens: false }, { library: true, opens: false }]) {
      const { deps, keys } = setup(account);
      expect(await keys.check(KEY)).toEqual({ ok: false, error: "wrongKey" });
      expect(deps.keepKey).not.toHaveBeenCalled();
      expect(deps.claimAccount).not.toHaveBeenCalled();
    }
  });

  it("claims an account that has no key yet before keeping the key, and keeps nothing when the claim fails", async () => {
    const claimed = setup({});
    expect(await claimed.keys.check(KEY)).toEqual({ ok: true });
    expect(claimed.deps.claimAccount).toHaveBeenCalledWith("session", KEY);
    expect(claimed.deps.keepKey).toHaveBeenCalledWith(KEY);

    const refused = setup({});
    refused.deps.claimAccount.mockRejectedValue(new Error("fetch failed"));
    expect(await refused.keys.check(KEY)).toMatchObject({ ok: false, error: "network" });
    expect(refused.deps.keepKey).not.toHaveBeenCalled();
  });

  it("makes no new key for an account that already has one, in any app", async () => {
    expect(await setup({ probe: "probe", opens: false }).keys.create()).toEqual({ ok: false, error: "hasLibrary" });
    expect(await setup({ library: true, opens: false }).keys.create()).toEqual({ ok: false, error: "hasLibrary" });
    const fresh = setup({});
    expect(await fresh.keys.create()).toMatchObject({ ok: true, words: expect.arrayContaining([expect.any(String)]) });
    expect(fresh.deps.keepKey).not.toHaveBeenCalled();
  });

  it("forgets a kept key the account no longer uses, and keeps it offline", async () => {
    const stale = setup({ probe: "new probe", opens: false });
    await stale.keys.forgetStale("session");
    expect(stale.deps.forgetKeyHere).toHaveBeenCalledTimes(1);

    const offline = setup({ offline: true });
    await offline.keys.forgetStale("session");
    expect(offline.deps.forgetKeyHere).not.toHaveBeenCalled();

    const current = setup({ probe: "probe" });
    await current.keys.forgetStale("session");
    expect(current.deps.forgetKeyHere).not.toHaveBeenCalled();
  });

  it("keeps the key here when another account signed in, or the key changed, before a slow answer came", async () => {
    for (const later of [{ token: "another session" }, { kept: Buffer.alloc(32, 9).toString("base64") }]) {
      const now = { token: "session", kept: KEY, ...later };
      const { deps } = setup({ probe: "new probe", opens: false });
      let shown = { token: "session", kept: KEY };
      const keys = createLibraryKeys({ ...deps, token: () => shown.token, keptKey: () => shown.kept });
      const checked = keys.forgetStale("session");
      shown = now;
      await checked;
      expect(deps.decryptProbe).toHaveBeenCalledTimes(1);
      expect(deps.forgetKeyHere).not.toHaveBeenCalled();
      deps.decryptProbe.mockClear();
    }
  });
});
