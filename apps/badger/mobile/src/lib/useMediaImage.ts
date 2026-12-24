import { useEffect, useState } from "react";
import { artworkDisplaySource, type ArtworkKind } from "@space/library-db-definition/artworkCopy";
import type { ArtworkSource } from "@space/shared/artworkImage";
import { readArtworkWithRetry } from "@space/shared/artworkRetry";
import { useAuth } from "../store/auth";
import { getStoredLibraryKey } from "./onboarding";
import { confirmCachedAsset, getCachedAssetUrl, getDecryptedAssetUrl } from "./assets";
import { onArtworkReread, rereadArtwork } from "./artworkReread";
import { onReachable } from "@space/mobile-media-proxy/reachability";

const PENDING: ArtworkSource = { kind: "pending" };
const NONE: ArtworkSource = { kind: "none" };

/** Sync seed: a picture already shown this session paints without a spinner flash. */
const seed = (path: string | null): ArtworkSource => {
  if (!path) return NONE;
  const cached = artworkDisplaySource(path) === "vault" ? getCachedAssetUrl(path) : null;
  return cached ? { kind: "url", url: cached } : PENDING;
};

/**
 * Where a poster, backdrop, still or profile picture stands for its tile (UX-WAIT-03), from the user's own encrypted
 * copy only (META-ART-01/02): the decrypted file on this device first, the user's storage on a miss. `url` is a local
 * `file://` URL; `none` means no picture, or a failed read waiting to be tried again; `pending` covers the read and a
 * picture whose copy is not made yet (a metadata-service path still in the library): screens never ask the metadata
 * service for a picture, the artwork copy (`lib/artworkCopy.ts`) fills the library in and the tile follows, and the
 * tile's stall clock shows the fallback meanwhile. A failed read (a flaky network) is tried again with growing waits and
 * once more when the phone comes back online, so a cover lost to a blip comes back. `kind` only documents the slot:
 * the reference already names the stored picture.
 */
export const useMediaImageSource = (path: string | null, _kind: ArtworkKind): ArtworkSource => {
  const { token } = useAuth();
  // Kept with the path it is for, so a tile handed another title never draws the previous picture.
  const [answer, setAnswer] = useState<{ path: string | null; source: ArtworkSource }>(() => ({ path, source: seed(path) }));
  // Bumped when the server becomes reachable again while the tile shows no picture: the read starts over.
  const [wake, setWake] = useState(0);
  const showsNone = answer.path === path && answer.source.kind === "none" && !!path && artworkDisplaySource(path) === "vault";

  // Only a tile with no picture listens. `onReachable` (OFFL-NET-01) fires on every return, so a train with many
  // tunnels retries after each one, including a weak link that never drops the device network.
  useEffect(() => {
    if (!showsNone) return undefined;
    return onReachable(() => {
      console.info("[artwork] artwork.vault.wake_online", { path });
      setWake((n) => n + 1);
    });
  }, [showsNone, path]);

  // The picture's file left the device or could not be drawn: read it again. The new file has the same URL, so the tile
  // goes through `pending` first, or the image view would keep its failed draw.
  useEffect(() => {
    if (!path) return undefined;
    return onArtworkReread(path, () => {
      setAnswer({ path, source: PENDING });
      setWake((n) => n + 1);
    });
  }, [path]);

  useEffect(() => {
    if (!path || artworkDisplaySource(path) !== "vault") return () => undefined;
    const cached = getCachedAssetUrl(path);
    if (cached) {
      setAnswer({ path, source: { kind: "url", url: cached } });
      void confirmCachedAsset(path).then((present) => {
        if (!present) rereadArtwork(path, "file_gone");
      });
      return () => undefined;
    }

    let cancelled = false;
    // The file on this device needs no session; the token and key are read only for a download from the user's storage.
    const credentials = async () => {
      if (!token) return null;
      const keyBase64 = await getStoredLibraryKey();
      return keyBase64 ? { token, keyBase64 } : null;
    };
    const run = readArtworkWithRetry(() => getDecryptedAssetUrl(path, credentials), {
      onMiss: ({ attempt, waitMs, error }) => {
        console.warn("[artwork] artwork.vault.read_failed_retrying", {
          path,
          attempt,
          waitMs,
          wake,
          error: error instanceof Error ? error.message : String(error),
        });
        if (!cancelled) setAnswer({ path, source: NONE });
      },
    });
    void run.done.then((assetUrl) => {
      if (cancelled) return;
      if (!assetUrl) console.info("[artwork] artwork.vault.no_picture", { path, wake });
      setAnswer({ path, source: assetUrl ? { kind: "url", url: assetUrl } : NONE });
    });
    return () => {
      cancelled = true;
      run.cancel();
    };
  }, [path, token, wake]);

  return answer.path === path ? answer.source : seed(path);
};

/** The picture's local URL alone, or null: for layers with no loading look (a hero glow, the player backdrop, the OS media panel). */
export const useMediaImage = (path: string | null, kind: ArtworkKind): string | null => {
  const source = useMediaImageSource(path, kind);
  return source.kind === "url" ? source.url : null;
};
