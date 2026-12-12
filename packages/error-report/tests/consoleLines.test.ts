/**
 * @req UX-SUP-05[badger-desktop,parrot]
 * @bugfix @regression-proof feedback-log-payloads-lost (Nadège's feedback 2026-12-11, feedback 8bcccf23)
 *
 * Electron hands main a window's console line as text, with each object argument as "[object Object]"; the scrubber
 * then took "Object" for a name, so nearly every line of her feedback log ended "[object <redacted>]". The window now
 * prints one line of text with the objects' fields.
 */
import { afterEach, describe, expect, it } from "vitest";
import { consoleLineOf, installConsoleLines } from "../src/consoleLines";
import { createErrorLog } from "../src/errorLog";

const P = "[console-lines]";

describe("a window console call becomes one line with its fields", () => {
  it("objects as key=value fields, nested as key.sub=value, arrays as JSON, errors as name: message", () => {
    const line = consoleLineOf(["[osc-action] received", { payload: { type: "next" }, currentEpisodeId: "ep-2", hasNext: true, ids: [1, 2] }, new TypeError("bad aid")]);
    console.info(`${P} phase=format line=${line}`);
    expect(line).toBe('[osc-action] received payload.type=next currentEpisodeId=ep-2 hasNext=true ids=[1,2] TypeError: bad aid');
  });

  it("the browser logger's shape (`[service]`, text, fields) reads as one line", () => {
    expect(consoleLineOf(["[badger-desktop-renderer]", "loadStream: reload loadfile track options", { scope: "mpv", audioTrack: 2, subtitleTrack: null }])).toBe(
      "[badger-desktop-renderer] loadStream: reload loadfile track options scope=mpv audioTrack=2 subtitleTrack=null",
    );
  });

  it("a cyclic object or a class instance does not loop or dump its internals", () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    class Engine { readonly secret = { deep: true }; }
    const line = consoleLineOf(["state", cyclic, { engine: new Engine(), at: new Date("2026-12-11T16:04:18.000Z") }]);
    console.info(`${P} phase=cyclic line=${line}`);
    expect(line).toBe("state a=1 self=[circular] engine=[object Engine] at=2026-12-11T16:04:18.000Z");
  });

  it("after scrubbing the fields stay and the names go (the feedback log's line)", () => {
    const log = createErrorLog({ now: () => new Date("2026-12-11T16:04:18.779Z") });
    log.record("info", "renderer", consoleLineOf(["[osc-action] navigating to next episode", { nextEpisodeId: "9a8b7c6d-1e2f-4a3b-8c9d-0e1f2a3b4c5d", title: "Blade Runner", number: "s01e02" }]));
    const text = log.read();
    console.info(`${P} phase=scrubbed log=${text}`);
    expect(text).toContain("[osc-action] navigating to next episode nextEpisodeId=<id> title=<redacted>");
    expect(text).not.toContain("Blade");
    expect(text).not.toContain("[object");
  });
});

describe("installConsoleLines", () => {
  const original = { ...console };
  afterEach(() => Object.assign(console, original));

  it("prints a call with an object as one line, leaves text, error and %-format calls as they are", () => {
    const seen: unknown[][] = [];
    const sink = { debug: (...a: unknown[]) => seen.push(["debug", ...a]), log: (...a: unknown[]) => seen.push(["log", ...a]), info: (...a: unknown[]) => seen.push(["info", ...a]), warn: (...a: unknown[]) => seen.push(["warn", ...a]), error: (...a: unknown[]) => seen.push(["error", ...a]) };
    installConsoleLines(sink as unknown as Console);
    sink.info("[track-prefs] x", { audioSource: "prefs" });
    sink.warn("plain", "words", 3);
    sink.log("%cstyled", "color: red", { a: 1 });
    const boom = new Error("boom");
    sink.error("failed", boom);
    console.info(`${P} phase=install seen=${JSON.stringify(seen)}`);
    expect(seen).toEqual([
      ["info", "[track-prefs] x audioSource=prefs"],
      ["warn", "plain", "words", 3],
      ["log", "%cstyled", "color: red", { a: 1 }],
      ["error", "failed", boom],
    ]);
  });
});
