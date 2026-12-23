import type { MediaDetails } from "@/lib/libraryDb";
import { plainDataEqual } from "@/lib/plainDataEqual";

/** Where details are read from: the open library. */
export type TitleDetailsSource = {
  getMediaDetails: (mediaId: string, options: { chunks: boolean }) => Promise<MediaDetails | null>;
};

export type HeldTitleDetails = ReturnType<typeof createHeldTitleDetails>;

/**
 * LIB-LOAD-02: the details of the titles somebody opened. The library's lists come without details, so a title's are
 * read when it is first asked for, held here, and read again only when a change names that title. Segment lists are
 * never held: Play reads them for the title it starts.
 *
 * Reads overlap (an open, a push, a write's refresh), so only the newest read of a title is kept.
 */
export const createHeldTitleDetails = ({
  onChange,
  log,
}: {
  onChange: (held: Record<string, MediaDetails>) => void;
  log: { warn: (fields: Record<string, unknown>, message: string) => void };
}) => {
  let held: Record<string, MediaDetails> = {};
  const reads = new Map<string, Promise<MediaDetails | null>>();

  const publish = (next: Record<string, MediaDetails>) => {
    held = next;
    onChange(next);
  };

  const put = (mediaId: string, details: MediaDetails | null) => {
    if (!details) {
      if (!held[mediaId]) return;
      const { [mediaId]: _gone, ...rest } = held;
      publish(rest);
      return;
    }
    // An unchanged answer keeps the object, so nothing showing the title renders again.
    if (plainDataEqual(held[mediaId], details)) return;
    publish({ ...held, [mediaId]: details });
  };

  const read = (source: TitleDetailsSource, mediaId: string): Promise<MediaDetails | null> => {
    const run: Promise<MediaDetails | null> = source.getMediaDetails(mediaId, { chunks: false }).then(
      (details) => {
        if (reads.get(mediaId) === run) {
          reads.delete(mediaId);
          put(mediaId, details);
        }
        return details;
      },
      (error: unknown) => {
        if (reads.get(mediaId) === run) reads.delete(mediaId);
        throw error;
      },
    );
    reads.set(mediaId, run);
    return run;
  };

  return {
    current: () => held,

    /** Reads one title and holds it. Rejects when the library cannot be read; what was held stays. */
    read,

    /**
     * Reads again the titles a change touched (`null` = any title), out of the held ones only. Resolves once these and
     * the reads already running are in, so a caller that just wrote sees its write. Never rejects.
     */
    refresh: async (source: TitleDetailsSource, changedMediaIds: readonly string[] | null): Promise<number> => {
      const wanted =
        changedMediaIds === null
          ? [...new Set([...Object.keys(held), ...reads.keys()])]
          : changedMediaIds.filter((mediaId) => held[mediaId] || reads.has(mediaId));
      for (const mediaId of wanted) {
        read(source, mediaId).catch((error: unknown) =>
          log.warn(
            { mediaId, message: error instanceof Error ? error.message : String(error) },
            "title details: read after a change failed",
          ),
        );
      }
      await Promise.allSettled([...reads.values()]);
      return wanted.length;
    },

    /** Drops the held titles that left the library. */
    keepOnly: (mediaIds: ReadonlySet<string>) => {
      const kept = Object.entries(held).filter(([mediaId]) => mediaIds.has(mediaId));
      if (kept.length !== Object.keys(held).length) publish(Object.fromEntries(kept));
    },

    /** Shows a write before it is stored; the returned function undoes it. Does nothing for a title that is not held. */
    update: (mediaId: string, transform: (details: MediaDetails) => MediaDetails): (() => void) => {
      const before = held[mediaId];
      if (!before) return () => undefined;
      publish({ ...held, [mediaId]: transform(before) });
      return () => {
        if (held[mediaId]) publish({ ...held, [mediaId]: before });
      };
    },

    /** Forgets everything, including the answers still on their way. */
    clear: () => {
      reads.clear();
      if (Object.keys(held).length > 0) publish({});
    },
  };
};
