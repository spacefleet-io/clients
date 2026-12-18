/**
 * META-ANON-18: what the reserve and the client tell the app about its anonymous tickets, so an opted-in error report
 * (REL-LOG-06) says why lookups failed without anyone reaching the app: how many tickets the reserve held when it
 * loaded, and how a refused lookup ended. Counts and fixed words only, never a ticket, a key or what was looked up.
 */

/** One thing worth a log line: the reserve read from storage, or a lookup the service refused tickets for. */
export type TicketDiagnostic =
  | { kind: "reserve_loaded"; held: number }
  | {
      kind: "lookup_refused";
      /** Tickets the service answered 401 to during this lookup. */
      refused: number;
      /** Of those, the ones whose 401 challenge matched the ticket: the service had already seen it spent. */
      provenSpent: number;
      /** Whether a later ticket of the same lookup got an answer. */
      recovered: boolean;
    };

/** What an app logs (`line` at `level`) and sets as report facts (`details`, `setReportDetail`) for one diagnostic. */
export interface TicketDiagnosticEntry {
  level: "info" | "warn";
  line: string;
  details: { tickets_held?: string; ticket_refusal?: "spent elsewhere" | "refused" };
}

const HELD_RANGES: readonly [number, string][] = [
  [600, "600+"],
  [300, "300-599"],
  [100, "100-299"],
  [10, "10-99"],
  [1, "1-9"],
];

/** The reserve size as a range: enough to tell a full reserve from a nearly empty one, not a count to match on. */
export const ticketsHeldRange = (held: number): string => HELD_RANGES.find(([floor]) => held >= floor)?.[1] ?? "0";

/**
 * META-ANON-18: a 401 whose challenge matched the ticket means the ticket was spent before this lookup sent it. The
 * client takes a ticket out of the store before sending it and never sends one twice, so it was spent by another copy
 * of the same reserve (a second install of the profile, a restored backup); a refusal without that proof points at a
 * key or environment mismatch instead.
 */
export const describeTicketDiagnostic = (event: TicketDiagnostic): TicketDiagnosticEntry => {
  if (event.kind === "reserve_loaded") {
    const held = ticketsHeldRange(event.held);
    return { level: "info", line: `tickets reserve loaded held=${held}`, details: { tickets_held: held } };
  }
  const summary = `tickets lookup refused=${event.refused} provenSpent=${event.provenSpent} recovered=${event.recovered ? "yes" : "no"}`;
  if (event.provenSpent > 0) {
    return {
      level: "warn",
      line: `${summary}: ${event.provenSpent} already spent elsewhere (another copy of this reserve or a restored backup)`,
      details: { ticket_refusal: "spent elsewhere" },
    };
  }
  return {
    level: "warn",
    line: `${summary}: refused without proof the tickets were spent (another key or environment?)`,
    details: { ticket_refusal: "refused" },
  };
};
