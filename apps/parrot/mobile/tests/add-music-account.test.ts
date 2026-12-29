/**
 * @test-id PARROT-MOBILE-ADD-MUSIC-ACCOUNT-001
 * @req PAR-UP-17
 * @why An import that ends must show its songs once, and the covers kept for a review must outlive every song still to send.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  listener: (_: unknown) => {},
  pickFiles: vi.fn(),
  pickFolder: vi.fn(),
  takeSharedFiles: vi.fn(),
  openReview: vi.fn(),
  clear: vi.fn(async (_userId: string) => {}),
}));
vi.mock("@space/mobile-shell/logger", () => ({ scopeLogger: () => ({ info: () => {}, warn: () => {} }) }));
vi.mock("@space/mobile-upload", () => ({
  pickFiles: fake.pickFiles,
  pickFolder: fake.pickFolder,
  takeSharedFiles: fake.takeSharedFiles,
  releaseFile: async () => {},
  openPhoneUploadQueue: () => ({
    snapshot: () => ({ batches: [] }),
    subscribe: (listener: (next: unknown) => void) => {
      fake.listener = listener;
      return () => {};
    },
    stop: () => {},
  }),
}));
vi.mock("../src/lib/addMusic", () => ({ classifyAddMusicError: () => "file" }));
vi.mock("../src/lib/addMusicPictures", () => ({ clearAddMusicPictures: fake.clear }));
vi.mock("../src/lib/addMusicWiring", () => ({ openPhoneAddMusicReview: fake.openReview, phoneAddMusicHandlers: () => ({}) }));

import { openAddMusicAccount } from "../src/lib/addMusicAccount";

const batch = (id: string, ended: boolean, setAside: unknown[] = []) => ({ id, ended, setAside });
const open = () => {
  const onImportEnded = vi.fn();
  const account = openAddMusicAccount({
    userId: "u1",
    openLibrary: async () => true,
    describe: () => ({ channel: "", title: "", text: "" }),
    onImportEnded,
  });
  return { account, onImportEnded };
};

beforeEach(() => vi.clearAllMocks());

describe("the signed-in account's imports", () => {
  it("refreshes the library once per import that ends, not for one that had already ended", () => {
    const { onImportEnded } = open();
    fake.listener({ batches: [batch("old", true), batch("a", false)] });
    expect(onImportEnded).not.toHaveBeenCalled();
    fake.listener({ batches: [batch("old", true), batch("a", true)] });
    fake.listener({ batches: [batch("old", true), batch("a", true)] });
    expect(onImportEnded).toHaveBeenCalledTimes(1);
  });

  it("keeps the covers while a song can still be sent again, and clears them after", () => {
    open();
    fake.listener({ batches: [batch("a", false)] });
    fake.listener({ batches: [batch("a", true, [{}])] });
    expect(fake.clear).not.toHaveBeenCalled();
    fake.listener({ batches: [batch("a", false)] });
    fake.listener({ batches: [batch("a", true)] });
    expect(fake.clear).toHaveBeenCalledExactlyOnceWith("u1");
  });

  it("keeps the covers of a review that is open when another import ends", async () => {
    fake.pickFiles.mockResolvedValue([{ uri: "a", name: "a.mp3", size: 1, relativePath: "a.mp3" }]);
    fake.openReview.mockResolvedValue({ scan: { entries: [], unreadable: [] }, calls: { cancelImport: async () => {} } });
    const { account } = open();
    await account.pick("files");
    expect(account.flow.state().step).toBe("review");
    fake.listener({ batches: [batch("a", false)] });
    fake.listener({ batches: [batch("a", true)] });
    expect(fake.clear).not.toHaveBeenCalled();
  });

  it("opens the review of songs another app shared, and nothing when none were", async () => {
    const { account } = open();
    fake.takeSharedFiles.mockResolvedValueOnce(null);
    expect(await account.takeShared()).toBe(false);
    expect(account.flow.state().step).toBe("idle");
    const shared = [{ uri: "s", name: "s.mp3", size: 1, relativePath: "s.mp3" }];
    fake.takeSharedFiles.mockResolvedValueOnce(shared);
    fake.openReview.mockResolvedValue({ scan: { entries: [], unreadable: [] }, calls: { cancelImport: async () => {} } });
    expect(await account.takeShared()).toBe(true);
    await vi.waitFor(() => expect(account.flow.state().step).toBe("review"));
    expect(fake.openReview.mock.lastCall?.[0]).toEqual(shared);
  });

  it("opens nothing when the picker is cancelled", async () => {
    fake.pickFolder.mockResolvedValue(null);
    const { account } = open();
    await account.pick("folder");
    expect(fake.openReview).not.toHaveBeenCalled();
    expect(account.flow.state()).toEqual({ step: "idle", problem: null });
  });
});
