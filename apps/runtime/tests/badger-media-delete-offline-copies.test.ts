/**
 * @req STOR-PLACE-10[runtime]
 * @bugfix @regression-proof
 *
 * Why this exists: the title delete unlinked the offline copies before the library delete ran, so a delete that
 * failed kept the title and lost its offline copies (#7547).
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeCommandRequest, RuntimeCommandResponse } from "@space/runtime-contracts";
import { BadgerModule } from "../src/modules/badger";

type DeleteInternals = { runMediaDelete(request: RuntimeCommandRequest): Promise<{ response: RuntimeCommandResponse }> };

describe("badger.media.delete and offline copies", () => {
  let root = "";
  let copy = "";
  let mod: BadgerModule;

  beforeEach(() => {
    process.env.BADGER_GC_INTERVAL_MS = "0";
    root = mkdtempSync(join(tmpdir(), "sf-media-delete-offline-"));
    copy = join(root, "copy.mp4");
    writeFileSync(copy, "offline");
    mod = new BadgerModule();
    vi.spyOn(mod.libraryDbService, "isOpen").mockReturnValue(true);
    vi.spyOn(mod.libraryDbService, "listLocalDownloads").mockResolvedValue([
      { fileId: "f-1", localPath: copy, schemaVersion: 1 },
    ] as unknown as Awaited<ReturnType<typeof mod.libraryDbService.listLocalDownloads>>);
  });

  afterEach(() => {
    mod.shutdown();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
    delete process.env.BADGER_GC_INTERVAL_MS;
  });

  const run = async () => {
    const { response } = await (mod as unknown as DeleteInternals).runMediaDelete({
      requestId: "r-1",
      command: "badger.media.delete",
      payload: { mediaId: "m-1" },
    } as unknown as RuntimeCommandRequest);
    console.info(`[media-delete-offline] ok=${response.ok} copyLeft=${existsSync(copy)}`);
    return response;
  };

  it("keeps the offline copy when the title could not be deleted", async () => {
    vi.spyOn(mod.libraryDbService, "call").mockRejectedValue(new Error("storage unreachable"));
    expect((await run()).ok).toBe(false);
    expect(existsSync(copy)).toBe(true);
  });

  it("removes the offline copy once the title is deleted", async () => {
    vi.spyOn(mod.libraryDbService, "call").mockResolvedValue({ deletedKeys: 2, reclaimedBytes: 20 });
    expect((await run()).ok).toBe(true);
    expect(existsSync(copy)).toBe(false);
  });
});
