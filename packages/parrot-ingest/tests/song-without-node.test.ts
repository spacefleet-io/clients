/**
 * @test-id PARROT-INGEST-SONG-NEUTRAL-001
 * @level unit
 * @why PAR-UP-17: the phone app reads a song's names, ids and library entries from `@space/parrot-ingest/song`, the
 *      code the desktop's import runs. The phone has no Node: one import of a Node module anywhere below that entry
 *      point and the phone app no longer builds.
 * @covers packages/parrot-ingest/src/song.ts
 * @covers packages/parrot-ingest/src/review.ts
 * @covers packages/parrot-ingest/src/reviewSession.ts
 */
import { builtinModules } from "node:module";
import path from "node:path";
import { expect, it } from "bun:test";

const nodeModulesReachedFrom = async (entry: string): Promise<string[]> => {
  const reached: string[] = [];
  const built = await Bun.build({
    entrypoints: [path.join(import.meta.dir, "../src", entry)],
    // Packages with a Node build and a plain one (music-metadata) give the plain one, as they do on the phone.
    target: "browser",
    plugins: [
      {
        name: "node-modules",
        setup: (build) => {
          build.onResolve({ filter: /.*/ }, ({ path: specifier, importer }) => {
            if (!builtinModules.includes(specifier.replace(/^node:/, ""))) return undefined;
            reached.push(`${specifier} from ${path.basename(importer)}`);
            return { path: specifier, external: true };
          });
        },
      },
    ],
  });
  expect(built.success).toBe(true);
  return reached;
};

it("reaches no Node module from the entry points the phone uses", async () => {
  expect(await nodeModulesReachedFrom("song.ts")).toEqual([]);
  expect(await nodeModulesReachedFrom("review.ts")).toEqual([]);
  expect(await nodeModulesReachedFrom("reviewSession.ts")).toEqual([]);
  // The same walk does see them in a file that has some.
  expect(await nodeModulesReachedFrom("hash.ts")).toEqual(["node:crypto from hash.ts"]);
});
