// @vitest-environment jsdom
/**
 * BADGER-DESKTOP-STREAM-SLOT-001
 * @level integration (the renderer's gate factory `lib/streamSlot.ts` over the real `@space/stream-slots` client with a
 * fake `fetch` speaking the API's answers, and the shared prompt `@space/ui/stream-slot-prompt` it drives)
 * @req ACCT-STREAM-01[badger-desktop]
 * @req ACCT-STREAM-02[badger-desktop]
 * @req ACCT-STREAM-03[badger-desktop]
 * @req ACCT-STREAM-04[badger-desktop]
 * @req ACCT-STREAM-08[badger-desktop]
 *
 * The account's stream limit on Badger desktop: a streamed film asks for a place first (app `badger`, the active
 * profile), at the limit the window lists every device playing, oldest first and preselected ("Stop and play here"
 * stops the chosen one, Cancel takes nothing and closes the player), a heartbeat answered "taken over" closes the
 * player and says "Playing on {device} now", and closing the player gives the place back. Pausing gives the place back
 * at once; play after that asks again, and Cancel there stays paused without closing the player (ACCT-STREAM-08).
 * A downloaded copy never reaches the gate (`useMpvPlaybackEngine` releases instead of acquiring), which the last case
 * pins at the gate's side.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLogReportSink } from "@space/error-report/log-reports";
import { createStreamSlotsClient, streamSlotText } from "@space/stream-slots";
import { StreamSlotPrompt, useStreamSlotState } from "@space/ui/stream-slot-prompt";
import { createDesktopStreamSlot, type DesktopStreamSlot } from "../src/renderer/src/lib/streamSlot";

const SUITE = "[BADGER-DESKTOP-STREAM-SLOT-001]";
const API = "http://api.test";
const PROFILE = "p-main";

type Call = { method: string; url: string; body: Record<string, unknown> | null; auth: string | null };
type Reply = { status: number; body: unknown };

const started = (streamId: string): Reply => ({
  status: 201,
  body: { streamId, profileId: PROFILE, heartbeatIntervalSeconds: 20, expiresInSeconds: 60 },
});
/** Three devices playing on the profile, given out of order: the window lists them oldest first. */
const PLAYING_ON = [
  { streamId: "s-phone", deviceName: "Kitchen phone", deviceType: "mobile", app: "badger", kind: "play", startedAt: "2026-11-11T09:00:00.000Z" },
  { streamId: "s-tv", deviceName: "Living room TV", deviceType: "tv", app: "badger", kind: "play", startedAt: "2026-11-11T08:00:00.000Z" },
  { streamId: "s-web", deviceName: null, deviceType: "web", app: "badger", kind: "play", startedAt: "2026-11-11T10:00:00.000Z" },
];
const atLimit3: Reply = { status: 409, body: { error: "stream_limit", limit: 3, playingOn: PLAYING_ON } };
const takenOver = (deviceName: string): Reply => ({
  status: 409,
  body: { error: "stream_taken_over", byDeviceName: deviceName, byDeviceType: "phone" },
});

let calls: Call[];
let starts: Reply[];
let beats: Reply[];
let intervals: Array<() => void>;
let closes: number;
let root: Root | null;
let host: HTMLElement | null;

const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  calls.push({ method, url, body, auth: new Headers(init?.headers).get("authorization") });
  let reply: Reply = { status: 204, body: null };
  if (method === "POST" && url.endsWith("/playback/streams")) reply = starts.shift() ?? { status: 500, body: { error: "no start reply queued" } };
  else if (url.endsWith("/heartbeat")) reply = beats.shift() ?? { status: 200, body: { expiresInSeconds: 60 } };
  console.info(`${SUITE} api ${method} ${url} ${JSON.stringify(body)} -> ${reply.status}`);
  return new Response(reply.body === null ? null : JSON.stringify(reply.body), {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });
});

const makeSlot = (): DesktopStreamSlot =>
  createDesktopStreamSlot({
    client: createStreamSlotsClient({ baseUrl: API, getToken: () => "desk-token", fetch: fakeFetch as unknown as typeof fetch }),
    getProfileId: () => PROFILE,
    closePlayback: () => {
      closes += 1;
    },
    timers: {
      setInterval: (callback) => {
        intervals.push(callback);
        return intervals.length - 1;
      },
      clearInterval: (handle) => {
        intervals[handle as number] = () => undefined;
      },
    },
  });

type Slot = DesktopStreamSlot;

function Prompt({ slot }: { slot: Slot }) {
  return (
    <StreamSlotPrompt
      state={useStreamSlotState(slot.gate)}
      language="en"
      closeLabel="Close"
      onAnswer={(answer) => slot.gate.answer(answer)}
      onDismiss={() => slot.gate.dismiss()}
    />
  );
}

const mount = async (slot: Slot) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Prompt slot={slot} />));
};

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await act(async () => await Promise.resolve());
};

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const streamPosts = () => calls.filter((call) => call.method === "POST" && call.url.endsWith("/playback/streams"));

beforeEach(() => {
  calls = [];
  starts = [];
  beats = [];
  intervals = [];
  closes = 0;
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

describe("Badger desktop player obeys the account's stream limit", () => {
  it("@req ACCT-STREAM-01[badger-desktop] a streamed film takes a place for the active profile and reuses it; closing gives it back", async () => {
    const slot = makeSlot();
    starts.push(started("s1"));
    expect(await slot.acquire()).toBe("play");
    console.info(`${SUITE} phase.started ${JSON.stringify(calls)}`);
    expect(streamPosts()).toHaveLength(1);
    expect(streamPosts()[0]).toMatchObject({
      url: `${API}/playback/streams`,
      body: { app: "badger", profileId: PROFILE, kind: "play", takeover: false },
      auth: "Bearer desk-token",
    });
    expect(slot.gate.getState().kind).toBe("playing");

    // Next episode / format reload: the place already held is reused, no second request.
    expect(await slot.acquire()).toBe("play");
    expect(streamPosts()).toHaveLength(1);

    // ACCT-STREAM-04: the player closed (engine teardown) → the place goes back at once.
    await slot.release();
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: `${API}/playback/streams/s1` });
    expect(slot.gate.getState().kind).toBe("idle");
    expect(closes).toBe(0);
  });

  const rows = () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="stream-slot-row"]')].map((row) => ({
      id: row.dataset.streamId,
      selected: row.dataset.selected,
      text: row.textContent,
    }));

  it("@req ACCT-STREAM-02[badger-desktop] at the limit the window lists every device oldest first, and the pick stops that one", async () => {
    const slot = makeSlot();
    await mount(slot);
    starts.push(atLimit3, started("s2"));
    const answer = slot.acquire();
    await settle();
    const prompt = byTestId("stream-slot-prompt");
    console.info(`${SUITE} phase.asked ${prompt?.textContent}; rows ${JSON.stringify(rows())}`);
    expect(prompt?.textContent).toContain("Already playing on 3 devices");
    expect(prompt?.textContent).toContain("Choose the one to stop, and play here instead.");
    expect(rows().map((row) => row.id)).toEqual(["s-tv", "s-phone", "s-web"]);
    expect(rows().map((row) => row.selected)).toEqual(["true", "false", "false"]);
    expect(rows()[2]?.text).toContain("a web browser");
    expect(byTestId("stream-slot-confirm")?.textContent).toBe("Stop and play here");
    expect(document.activeElement).toBe(byTestId("stream-slot-confirm"));
    expect(byTestId("stream-slot-cancel")?.textContent).toBe("Cancel");

    // Not the oldest: the kitchen phone.
    await act(async () => document.querySelectorAll<HTMLElement>('[data-testid="stream-slot-row"]')[1]?.click());
    expect(rows().map((row) => row.selected)).toEqual(["false", "true", "false"]);
    await act(async () => byTestId("stream-slot-confirm")?.click());
    expect(await answer).toBe("play");
    await settle();
    console.info(`${SUITE} phase.picked ${JSON.stringify(streamPosts().map((call) => call.body))}`);
    expect(streamPosts().map((call) => call.body?.takeover)).toEqual([false, true]);
    expect(streamPosts()[1]?.body).toMatchObject({ app: "badger", takeover: true, takeoverStreamId: "s-phone" });
    expect(slot.gate.getState().kind).toBe("playing");
    expect(byTestId("stream-slot-prompt")).toBeNull();
    expect(closes).toBe(0);
  });

  it("@req ACCT-STREAM-02[badger-desktop] Cancel takes nothing over and closes the player", async () => {
    const slot = makeSlot();
    await mount(slot);
    starts.push(atLimit3);
    const answer = slot.acquire();
    await settle();
    expect(rows()).toHaveLength(3);

    await act(async () => byTestId("stream-slot-cancel")?.click());
    expect(await answer).toBe("cancel");
    await settle();
    console.info(`${SUITE} phase.cancelled ${JSON.stringify(calls)}`);
    expect(streamPosts()).toHaveLength(1);
    expect(closes).toBe(1);
    expect(slot.gate.getState().kind).toBe("idle");
    expect(byTestId("stream-slot-prompt")).toBeNull();
  });

  it("@req ACCT-STREAM-08[badger-desktop] pause gives the place back at once; play at the limit asks, Cancel stays paused", async () => {
    const slot = makeSlot();
    await mount(slot);
    starts.push(started("s4"));
    expect(await slot.acquire()).toBe("play");
    await slot.pause();
    console.info(`${SUITE} phase.paused ${JSON.stringify(calls.map((call) => `${call.method} ${call.url}`))}`);
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: `${API}/playback/streams/s4` });
    expect(slot.pausedByUser()).toBe(true);
    expect(slot.gate.holding).toBe(false);
    expect(byTestId("stream-slot-prompt")).toBeNull();
    // A second pause report (mpv's own) gives nothing back twice.
    await slot.pause();
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);

    starts.push(atLimit3);
    const resumed = slot.resume();
    await settle();
    console.info(`${SUITE} phase.resume-asked rows ${JSON.stringify(rows())}`);
    expect(rows()).toHaveLength(3);
    await act(async () => byTestId("stream-slot-cancel")?.click());
    expect(await resumed).toBe("cancel");
    await settle();
    // Cancel after a pause stays paused: the player is not closed, and the next play asks again.
    expect(closes).toBe(0);
    expect(slot.pausedByUser()).toBe(true);
    expect(byTestId("stream-slot-prompt")).toBeNull();

    starts.push(started("s5"));
    expect(await slot.resume()).toBe("play");
    console.info(`${SUITE} phase.resumed ${JSON.stringify(streamPosts().map((call) => call.body))}`);
    expect(streamPosts()).toHaveLength(3);
    expect(slot.gate.getState().kind).toBe("playing");
    expect(slot.pausedByUser()).toBe(false);
    // Play with nothing paused just plays, no request.
    expect(await slot.resume()).toBe("play");
    expect(streamPosts()).toHaveLength(3);
    await slot.release();
  });

  it("@req ACCT-STREAM-02[badger-desktop] another device taking the place over closes the player and says where it plays now", async () => {
    const slot = makeSlot();
    await mount(slot);
    starts.push(started("s3"));
    expect(await slot.acquire()).toBe("play");
    beats.push(takenOver("Kitchen phone"));
    await act(async () => intervals[0]?.());
    await settle();
    const prompt = byTestId("stream-slot-prompt");
    console.info(`${SUITE} phase.taken-over ${prompt?.textContent}`);
    expect(closes).toBe(1);
    expect(prompt?.textContent).toContain(streamSlotText("en", "playingElsewhere", { deviceName: "Kitchen phone", deviceType: "phone" }));
    await act(async () => byTestId("stream-slot-close")?.click());
    expect(byTestId("stream-slot-prompt")).toBeNull();
    expect(slot.gate.getState().kind).toBe("idle");
  });

  it("@bugfix @req ACCT-STREAM-05[badger-desktop] no answer plays on and files no error report; a server error plays on and files one", async () => {
    const reported: string[] = [];
    setLogReportSink((level, scope, line) => reported.push(`${level} ${scope} ${line}`));
    try {
      const slot = makeSlot();
      fakeFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      expect(await slot.acquire()).toBe("play");
      expect(reported).toEqual([]);
      await slot.release();
      starts.push({ status: 503, body: { error: "unavailable" } });
      expect(await slot.acquire()).toBe("play");
      console.info(`${SUITE} phase.reported ${JSON.stringify(reported)}`);
      expect(reported).toEqual([expect.stringContaining("stream_slot.request_failed status=503")]);
      await slot.release();
    } finally {
      setLogReportSink(undefined);
    }
  });

  it("@req ACCT-STREAM-03[badger-desktop] a release with no place held (a downloaded copy) sends nothing", async () => {
    const slot = makeSlot();
    await slot.release();
    expect(calls).toEqual([]);
    expect(slot.gate.getState().kind).toBe("idle");
  });
});
