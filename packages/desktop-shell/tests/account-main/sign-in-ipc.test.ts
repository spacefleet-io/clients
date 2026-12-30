/**
 * ACCT-SIGNIN-05, ACCT-AUTH-01: the sign-in calls a desktop app's window makes to its main process. The SpaceFleet API
 * is the only fake; the window's side is a plain table of the registered handlers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, completeProviderSignIn, getFounderStatus, getMe, login, startProviderSignIn } from "@space/shared/api";
import { registerSignInIpc, type SignInChannels, type SignInIpcDeps } from "../../src/account-main";
import type { AccountUser } from "../../src/account";

vi.mock("@space/shared/api", async (original) => ({
  ...(await original<typeof import("@space/shared/api")>()),
  getFounderStatus: vi.fn(),
  getMe: vi.fn(),
  login: vi.fn(),
  startProviderSignIn: vi.fn(),
  completeProviderSignIn: vi.fn(),
}));

/** Every channel is named after its call. */
const channels = new Proxy({} as SignInChannels, { get: (_target, name) => String(name) });
const ANA = { id: "ana", email: "ana@example.com" };

const setup = (over: Partial<SignInIpcDeps> = {}) => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const steps: string[] = [];
  let user: AccountUser | null = null;
  const deps: SignInIpcDeps = {
    appId: "dodo",
    returnScheme: "dodo",
    apiBaseUrl: "https://api.example.com",
    platform: "linux",
    language: () => "fr",
    token: () => null,
    user: () => user,
    forgetPreviousAccount: async () => void steps.push(`forget ${user?.id}`),
    signIn: async (next, token) => {
      user = next;
      steps.push(`sign in ${next.id} with ${token}`);
    },
    keys: { verify: async () => ({ ok: true }), check: async () => ({ ok: true }) },
    keepKey: async () => undefined,
    takeProviderReturn: () => null,
    armProviderReturn: () => void steps.push("armed"),
    openExternal: async (url) => void steps.push(`opened ${url}`),
    log: (line) => console.info(line),
    fail: (line) => console.info(line),
    ...over,
  };
  registerSignInIpc({ handle: (channel, listener) => void handlers.set(channel, listener) }, channels, deps);
  return { steps, call: (channel: keyof SignInChannels, ...args: unknown[]) => handlers.get(channel)!({}, ...args) };
};

const session = (user: AccountUser, token: string) => ({ user, token }) as unknown as Awaited<ReturnType<typeof login>>;

beforeEach(() => vi.clearAllMocks());

describe("registerSignInIpc", () => {
  it("answers the window without the token, and forgets another account's data before keeping the new session", async () => {
    const { steps, call } = setup();
    vi.mocked(login).mockResolvedValueOnce(session(ANA, "t1")).mockResolvedValueOnce(session(ANA, "t2")).mockResolvedValueOnce(session({ id: "ben", email: "b@example.com" }, "t3"));
    const answer = await call("signIn", { email: " ana@example.com ", password: "pw" });
    expect(answer).toEqual({ ok: true, user: ANA });
    expect(vi.mocked(login).mock.calls[0]?.[0]).toBe("ana@example.com");
    await call("signIn", { email: "ana@example.com", password: "pw" });
    await call("signIn", { email: "b@example.com", password: "pw" });
    expect(steps).toEqual(["sign in ana with t1", "sign in ana with t2", "forget ana", "sign in ben with t3"]);
  });

  it("@req ACCT-SIGNIN-05 starts a provider sign-in that comes back to this app, watching for the return first", async () => {
    const { steps, call } = setup();
    vi.mocked(startProviderSignIn).mockResolvedValue({ url: "https://accounts.example.com/start" });
    expect(await call("providerStart", "google", "challenge")).toEqual({ ok: true });
    expect(startProviderSignIn).toHaveBeenCalledWith("google", { returnTo: "dodo://auth/provider", surface: "desktop", clientChallenge: "challenge", uiLanguage: "fr" });
    expect(steps).toEqual(["armed", "opened https://accounts.example.com/start"]);
  });

  it("@req ACCT-SIGNIN-05 opens nothing for an unknown provider or an address that is not https", async () => {
    const { steps, call } = setup();
    vi.mocked(startProviderSignIn).mockResolvedValue({ url: "file:///etc/passwd" });
    expect(await call("providerStart", "toString", "challenge")).toMatchObject({ ok: false });
    expect(startProviderSignIn).not.toHaveBeenCalled();
    expect(await call("providerStart", "google", "challenge")).toMatchObject({ ok: false });
    expect(steps).toEqual([]);
  });

  it("@req ACCT-SIGNIN-05 says whether the returned code can be tried again", async () => {
    const { steps, call } = setup();
    const refuse = (status: number, payload: ConstructorParameters<typeof ApiError>[1]) => vi.mocked(completeProviderSignIn).mockRejectedValueOnce(new ApiError(status, payload));
    const complete = () => call("providerComplete", { code: "c", verifier: "v" });
    refuse(401, { error: "two_factor_required", method: "totp" });
    expect(await complete()).toMatchObject({ ok: false, failure: "twoFactorRequired", method: "totp" });
    refuse(503, {});
    expect(await complete()).toMatchObject({ ok: false, failure: "serverError" });
    refuse(400, { error: "invalid_code" });
    expect(await complete()).toEqual({ ok: false, error: "invalid_code" });
    refuse(401, { error: "invalid_credentials" });
    expect(await complete()).toEqual({ ok: false, error: "provider_failed" });
    expect(steps).toEqual([]);
  });

  // @bugfix @regression-proof Bugsink PARROT-DESKTOP-26 (0.1.187, 2026-12-29): the founder status read of a computer
  // without network was sent as an error report.
  it.each(["getFounderStatus", "getAccountLanguage", "getNewsOptIn"] as const)("@req REL-LOG-06[parrot] reports a failed %s only when the server was reached", async (channel) => {
    const fail = vi.fn();
    const log = vi.fn();
    const { call } = setup({ token: () => "t1", log, fail });
    const read = channel === "getFounderStatus" ? vi.mocked(getFounderStatus) : vi.mocked(getMe);
    read.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await call(channel)).toEqual({ ok: false });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("server not reached"));
    expect(fail).not.toHaveBeenCalled();
    read.mockRejectedValueOnce(new ApiError(503, { error: "unavailable" }));
    expect(await call(channel)).toEqual({ ok: false });
    expect(fail).toHaveBeenCalledTimes(1);
  });
});
