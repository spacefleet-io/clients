/**
 * Which device a sign-in belongs to, and which sign-ins are a new device (ACCT-PAIR-03, UX-NOTICE-05). A device that
 * signs in again gets a new session, so sessions are matched by the device's kind and name. A sign-in without a name
 * cannot be matched to a known device: it always counts as new.
 */
const DEVICE_KINDS = ["desktop", "mobile", "tv", "kodi", "jellyfin", "web"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number] | "other";

export type DeviceSession = {
  id: string;
  current?: boolean;
  deviceName?: string | null;
  deviceType?: string | null;
  clientType?: string | null;
  createdAt?: string | null;
};

/** The kind of device a session belongs to: its declared type, else the client it signed in with. */
export const sessionDeviceKind = (session: Pick<DeviceSession, "deviceType" | "clientType">): DeviceKind => {
  const declared = session.deviceType?.toLowerCase();
  const client = session.clientType?.toLowerCase().replace(/^(badger|parrot|client)-/, "");
  return DEVICE_KINDS.find((kind) => kind === declared) ?? DEVICE_KINDS.find((kind) => kind === client) ?? "other";
};

/** The same for every sign-in of one named device; `null` for a sign-in without a name. */
export const namedDeviceKey = (session: Pick<DeviceSession, "deviceName" | "deviceType" | "clientType">): string | null => {
  const name = session.deviceName?.trim();
  return name ? `${sessionDeviceKind(session)}:${name}` : null;
};

/**
 * The sessions to announce as new devices, given the session ids already `known` here: never the current device, never
 * another sign-in of a known one, and a named device once, at its first sign-in.
 */
export const newDeviceSessions = <S extends DeviceSession>(known: ReadonlySet<string>, sessions: readonly S[]): S[] => {
  const isKnown = (session: S) => Boolean(session.current) || known.has(session.id);
  const knownDevices = new Set(sessions.filter(isKnown).map(namedDeviceKey));
  const first = new Map<string, S>();
  for (const session of sessions) {
    if (isKnown(session)) continue;
    const device = namedDeviceKey(session);
    if (device !== null && knownDevices.has(device)) continue;
    const key = device ?? `session:${session.id}`;
    const earlier = first.get(key);
    if (!earlier || Date.parse(session.createdAt ?? "") < Date.parse(earlier.createdAt ?? "")) first.set(key, session);
  }
  return [...first.values()];
};
