import { resolveGatewayCandidates } from "./playbackGateway";
import type { StartProxyConfig } from "./types";

/**
 * What `MediaProxy.start` needs to read the account's own files. Rejects when the account cannot be reached, which is
 * why it is asked before the running proxy is touched: a proxy restarted without the account forgets its files, and a
 * player waiting for the network could then not go on by itself.
 */
export const accountProxyConfig = async (request: { token: string; appId: string; profileId: () => Promise<string> }): Promise<StartProxyConfig> => ({
  clientKind: "storage-tunnel",
  profileId: await request.profileId(),
  gatewayBaseUrls: await resolveGatewayCandidates(request.token, null),
  authToken: request.token,
  appId: request.appId,
});
