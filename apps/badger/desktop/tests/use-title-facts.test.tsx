// @vitest-environment jsdom
/**
 * @test-id DESKTOP-TITLE-FACTS-001
 * @level unit (jsdom)
 * @req LIB-LOAD-02[badger-desktop]
 *
 * Filters and search need every title's people, qualities and languages, which the library list does not carry. They
 * are read when a filter or the search opens, not at launch, and again when the library changes.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { LibraryTitleFacts } from "@space/shared/libraryFacets";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const library = vi.hoisted(() => ({ reads: [] as PromiseWithResolvers<unknown>[] }));
vi.mock("@/lib/libraryContext", () => {
  const actions = {
    listTitleFacts: () => {
      const read = Promise.withResolvers<unknown>();
      library.reads.push(read);
      return read.promise;
    },
  };
  return { useLibraryActions: () => actions };
});

import { useTitleFacts } from "../src/renderer/src/lib/useTitleFacts";

const facts = (mediaId: string, cast: string[]): LibraryTitleFacts => ({ mediaId, cast, qualities: [], directors: [], audioLanguages: [], subtitleLanguages: [] });

it("reads nothing until it is needed, follows the library, and keeps the last answer when a read fails", async () => {
  let seen: ReturnType<typeof useTitleFacts> = null;
  const Probe = ({ enabled, media }: { enabled: boolean; media: unknown[] }) => {
    seen = useTitleFacts(enabled, media);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const render = (enabled: boolean, media: unknown[]) => act(async () => root.render(<Probe enabled={enabled} media={media} />));
  const cast = () => seen?.get("m1")?.cast;
  const [first, second, third] = [[1], [2], [3]];

  await render(false, first);
  expect(library.reads).toHaveLength(0);

  await render(true, first);
  await render(true, second);
  await act(async () => library.reads[1].resolve([facts("m1", ["Brigitte Helm"])]));
  await act(async () => library.reads[0].resolve([facts("m1", ["Old Answer"])]));
  console.info(`[title-facts] reads=${library.reads.length} cast=${JSON.stringify(cast())}`);
  expect(cast()).toEqual(["Brigitte Helm"]);

  await render(true, third);
  await act(async () => library.reads[2].reject(new Error("read failed")));
  expect(cast()).toEqual(["Brigitte Helm"]);
  await act(async () => root.unmount());
});
