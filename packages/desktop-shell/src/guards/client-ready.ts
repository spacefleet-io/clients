export type ClientReadyStatus = "checking" | "needs_login" | "needs_key" | "ready";

export type ClientReadyDecisionInput = {
  hasUser: boolean;
  /** Null while this user's key acknowledgement is still being read. */
  keyAcknowledged: boolean | null;
  isKeyError: boolean;
};

/** The library's own loading is not part of it: "Who's watching?" shows while the library opens (UX-PROF-02). */
export const resolveClientReadyStatus = (input: ClientReadyDecisionInput): ClientReadyStatus => {
  if (!input.hasUser) return "needs_login";
  if (input.isKeyError || input.keyAcknowledged === false) return "needs_key";
  return input.keyAcknowledged === null ? "checking" : "ready";
};
