import { PARROT_LIGHT_COPY } from "@space/parrot-core";

/**
 * PAR-QUOTA-01: the bytes a song's light copy will take on the account (PAR-FMT-02: Opus at 64 kbps), none when the
 * song's length is unknown. Every song gets one at import; songs over 90 minutes only on a strong computer, counted
 * all the same, which errs on the side of stopping an import that might not fit.
 */
export const parrotLightCopyBytes = (durationMs: number | null): number =>
  durationMs && durationMs > 0 ? Math.round(((durationMs / 1000) * PARROT_LIGHT_COPY.bitrateKbps * 1000) / 8) : 0;
