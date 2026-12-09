/**
 * The device's pieces of the title-sets pass (`titleSetsRunner.ts`, ACCT-PROF-03) for one open library: the metadata
 * service's `details` op, the artwork copy's upload into the user's storage (META-ART-01), the ticket floor the
 * artwork copy keeps and the account language. Kept apart from the library store so the store does not load the
 * tunnel and ticket modules.
 */
import { createVaultArtworkUpload } from "@space/library-db-definition/artworkCopy";
import { scopeLogger } from "@space/mobile-shell/logger";
import { ARTWORK_COPY_TICKET_FLOOR } from "./artworkCopy";
import { storeEncryptedArtwork } from "./libraryArtworkCopy";
import { fetchArtworkImage, metadataClient, onTicketsArrived, ticketsHeld } from "./metadata/runtime";
import { startTitleSets, type TitleSetsDb, type TitleSetsRunner } from "./titleSetsRunner";

const log = scopeLogger("title-sets");

export const startLibraryTitleSets = (options: {
  db: TitleSetsDb;
  token: string;
  keyBase64: string;
  /** The ACCOUNT's language, asked at each pass. */
  accountLanguage: () => string;
  onChanged: () => void;
}): TitleSetsRunner => {
  const runner = startTitleSets({
    db: options.db,
    accountLanguage: options.accountLanguage,
    details: (type, catalogId, language) => metadataClient.details(type, catalogId, language),
    canSpend: async () => (await ticketsHeld()) > ARTWORK_COPY_TICKET_FLOOR,
    uploadArtwork: createVaultArtworkUpload({
      fetchImage: fetchArtworkImage,
      storeEncrypted: (bytes, contentType) => storeEncryptedArtwork(options.token, options.keyBase64, bytes, contentType),
      onError: (stage, error) => log.warn("upload.failed", { stage, reason: error instanceof Error ? error.message : String(error) }),
    }),
    onChanged: options.onChanged,
    log: (event, detail) => log.info(event, detail),
  });
  // A pass stopped for want of tickets resumes when a batch lands.
  const unsubscribeTickets = onTicketsArrived(() => runner.request("tickets"));
  return {
    ...runner,
    stop: () => {
      unsubscribeTickets();
      runner.stop();
    },
  };
};
