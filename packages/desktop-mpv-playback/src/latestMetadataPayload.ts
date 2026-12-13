/**
 * Which metadata payload a send carries to sf.lua (PLAY-TRACK-07 interim).
 *
 * A payload is a snapshot: the subtitles on disk, the skip markers, the labels at the moment it was built. Several
 * are built per play, and their sends do not land in build order: the launch builds one before mpv spawns and sends it
 * once mpv's socket is up, while the skip-marker re-send builds a newer one and sends it at once. Each send replaces
 * sf.lua's whole list, so an older payload sent last wiped the newer one's subtitles (desktop-e2e 0.1.182, E02: mpv
 * with no subtitle while the app showed one on). A send keeps its moment (the backdrop handoff sends only after the
 * stream's loadfile), but carries the newest payload built so far.
 */
export type LatestMetadataPayload<P extends object> = {
  /** Call when a build starts; hand the ticket to `built`. Builds are ordered by when they began. */
  begin: () => number;
  /** Records a finished build. */
  built: (ticket: number, payload: P) => void;
  /** The payload a send should carry: `payload`, or the newest one built after it. A payload never built here is kept. */
  resolve: (payload: P) => P;
};

export const createLatestMetadataPayload = <P extends object>(): LatestMetadataPayload<P> => {
  let nextTicket = 0;
  const tickets = new WeakMap<P, number>();
  let latest: { ticket: number; payload: P } | null = null;
  return {
    begin: () => {
      nextTicket += 1;
      return nextTicket;
    },
    built: (ticket, payload) => {
      tickets.set(payload, ticket);
      if (!latest || ticket > latest.ticket) latest = { ticket, payload };
    },
    resolve: (payload) => {
      const ticket = tickets.get(payload);
      if (ticket === undefined || !latest || latest.ticket <= ticket) return payload;
      return latest.payload;
    },
  };
};
