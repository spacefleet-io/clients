/**
 * PRIV-KEY-01: when a desktop app's session token and library key are written and dropped, over in-memory secret files.
 */
import { describe, expect, it } from "vitest";
import { openAccountSecrets, type AccountState } from "../../src/account-main";

const memoryFile = (initial: string | null = null) => {
  let value = initial;
  return {
    read: async () => value,
    write: async (next: string) => void (value = next),
    remove: () => void (value = null),
    stored: () => value,
  };
};

const open = async (account: AccountState, stored: { token?: string; key?: string } = {}) => {
  let state = account;
  const session = memoryFile(stored.token ?? null);
  const libraryKey = memoryFile(stored.key ?? null);
  const secrets = await openAccountSecrets({
    session,
    libraryKey,
    state: () => state,
    saveState: async (next) => void (state = next),
    log: (line) => console.info(line),
  });
  return { secrets, session, libraryKey, state: () => state };
};

const ANA = { id: "ana", email: "ana@example.com" };
const BEN = { id: "ben", email: "ben@example.com" };

describe("@req PRIV-KEY-01 openAccountSecrets", () => {
  it("a Sign out forgets the session and the key", async () => {
    const { secrets, session, libraryKey, state } = await open({ user: ANA, keyOwnerId: null }, { token: "t", key: "k" });
    await secrets.signOut("signOut");
    expect([secrets.token(), secrets.libraryKey(), session.stored(), libraryKey.stored()]).toEqual([null, null, null, null]);
    expect(state()).toEqual({ user: null, keyOwnerId: null });
  });

  it("a session the server refused keeps the key, for that account only", async () => {
    const same = await open({ user: ANA, keyOwnerId: null }, { token: "t", key: "k" });
    await same.secrets.signOut("sessionRejected");
    expect(same.session.stored()).toBeNull();
    expect(same.state()).toEqual({ user: null, keyOwnerId: "ana" });
    await same.secrets.signIn(ANA, "t2");
    expect([same.secrets.token(), same.secrets.libraryKey()]).toEqual(["t2", "k"]);
    expect(same.state()).toEqual({ user: ANA, keyOwnerId: null });

    const other = await open({ user: null, keyOwnerId: "ana" }, { key: "k" });
    await other.secrets.signIn(BEN, "t3");
    expect([other.secrets.token(), other.secrets.libraryKey(), other.libraryKey.stored()]).toEqual(["t3", null, null]);
  });
});
