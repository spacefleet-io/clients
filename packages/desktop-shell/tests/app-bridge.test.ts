/**
 * @covers packages/desktop-shell/src/appBridge.ts
 */
import { describe, expect, it, vi } from "vitest";
import { createDesktopAppBridge, desktopAppChannels } from "../src/appBridge";

type Handler = (event: unknown, value: unknown) => void;

const fakeIpc = () => {
  const handlers = new Map<string, Set<Handler>>();
  return {
    invoke: vi.fn(async () => undefined),
    sendSync: () => 1000,
    on: (channel: string, handler: Handler) => handlers.set(channel, (handlers.get(channel) ?? new Set()).add(handler)),
    removeListener: (channel: string, handler: Handler) => handlers.get(channel)?.delete(handler),
    emit: (channel: string, value?: unknown) => handlers.get(channel)?.forEach((handler) => handler({}, value)),
  };
};

describe("the bridge every desktop app shares", () => {
  // @req REL-FAM-02
  it("@req REL-FAM-02 keeps the two apps' channels apart", () => {
    expect(desktopAppChannels("parrot").signIn).toBe("parrot:auth:sign-in");
    expect(desktopAppChannels("dodo").signIn).toBe("dodo:auth:sign-in");
  });

  it("passes an event's value without Electron's event, and stops after unsubscribing", () => {
    const ipc = fakeIpc();
    const channels = desktopAppChannels("dodo");
    const bridge = createDesktopAppBridge(ipc as unknown as Parameters<typeof createDesktopAppBridge>[0], channels, {});
    const seen: unknown[] = [];
    const stop = bridge.onPaymentReturn((paymentId) => seen.push(paymentId));
    ipc.emit(channels.paymentReturnEvent, "p1");
    ipc.emit(desktopAppChannels("parrot").paymentReturnEvent, "other app");
    stop();
    ipc.emit(channels.paymentReturnEvent, "p2");
    expect(seen).toEqual(["p1"]);
  });
});
