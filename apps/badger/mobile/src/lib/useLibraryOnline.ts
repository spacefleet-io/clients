import { useReach } from "@space/mobile-media-proxy/reachability";
import { useNetworkOnline } from "./networkListener";
import { useLibraryStatus } from "../store/library";

/**
 * Whether titles can stream right now (OFFL-PLAY-03, OFFL-NET-01): the phone has a network, the shared reachability
 * state does not hold the server unreachable (a weak or captive link with a network attached), AND the library did not
 * fall back to its cache because the API was unreachable. Any one failing is offline; all recover on their own (the
 * reachability probe and the library's recovery on every return of the server), so the grey lifts without a restart.
 */
export const useLibraryOnline = (): boolean => {
  const network = useNetworkOnline();
  const reach = useReach();
  const { loadStatus } = useLibraryStatus();
  return network && reach !== "offline" && !(loadStatus.kind === "offline" && loadStatus.reason === "network");
};
