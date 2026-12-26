/**
 * @bugfix @regression-proof (issue #7960, Mac): the first metadata send left before mpv's socket was up, opened the late
 * subtitle gate anyway, and both late lists were lost. The next send reached mpv with the launch list, which held no
 * subtitle, so the app showed French on while mpv had no subtitle track.
 */
import type { MpvCommand } from "@space/mpv-protocol";
import { createLaunchMetadataGate, fillLateSidecars, type SubtitleSidecar } from "@space/desktop-mpv-playback";
import { describe, expect, it } from "vitest";
import { sendMetadataBatch } from "../src/renderer/src/lib/mpvMetadataBackoff";

const quiet = { debug: () => {}, info: () => {}, warn: () => {} };

describe("[@bugfix][@regression-proof] late subtitles after a launch send mpv never got", () => {
  it("@req PLAY-TRACK-07[badger-desktop] the late list waits for the send that reaches mpv, and lands after it", async () => {
    let socketUp = false;
    const received: SubtitleSidecar[][] = [];
    const send = async (command: MpvCommand) => {
      if (!socketUp) return "socket-missing" as const;
      received.push(JSON.parse(String(command.command[2])) as SubtitleSidecar[]);
      return "ok" as const;
    };
    const subtitlesCommand = (list: SubtitleSidecar[]): MpvCommand => ({
      command: ["script-message", "sf-subtitles-json", JSON.stringify(list)],
    });

    const payload = { subtitles: [] as SubtitleSidecar[] };
    const gate = createLaunchMetadataGate<typeof payload>();
    const sendLaunchPayload = async () => {
      const result = await sendMetadataBatch([subtitlesCommand(payload.subtitles)], send, () => true, {
        subPipeline: quiet,
        playbackDebug: quiet,
      });
      return gate.sent(payload, result.subtitlesDelivered);
    };

    const gateOpen = gate.arm(payload);
    const fill = fillLateSidecars({
      ready: [],
      pending: [{ url: "https://e2e.invalid/fr.srt", lang: "fr", selected: true }],
      cache: async (entries) => entries.map((entry) => ({ ...entry, url: "/cache/fr.srt" })),
      stillSelected: () => true,
      isCurrent: () => true,
      send: async (list) => {
        await gateOpen;
        await send(subtitlesCommand(list));
      },
      log: quiet,
    });

    expect(await sendLaunchPayload()).toBe(false);
    socketUp = true;
    expect(await sendLaunchPayload()).toBe(true);
    await fill.settled;

    expect(received.map((list) => list.map((entry) => entry.url))).toEqual([[], ["/cache/fr.srt"]]);
  });
});
