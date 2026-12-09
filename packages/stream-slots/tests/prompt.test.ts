/**
 * @level unit
 * `streamSlotPrompt`: the ACCT-STREAM-02 limit question every app draws in the desktop update dialog's design: one
 * row per device playing (oldest first, selected), "Stop and play here" and "Cancel", in en, fr, nl and de. Times are
 * pinned to UTC with a fixed `now` so the "playing since" text is deterministic.
 */
import { describe, expect, it } from "vitest";
import { streamSlotPrompt, type PlayingOnDevice } from "../src/index";

const SUITE = "stream-slots.prompt";
const NOW = new Date("2026-12-09T14:37:00Z");
const OPTIONS = { now: NOW, timeZone: "UTC" };

// Chris's prod case (2026-12-09), listed newest first so the model's own ordering is what the test sees.
const PLAYING: PlayingOnDevice[] = [
  { streamId: "pixel", deviceName: null, deviceType: "mobile", startedAt: "2026-12-09T14:36:00Z" },
  { streamId: "office-pc", deviceName: "office-pc", deviceType: "desktop", startedAt: "2026-12-09T14:35:00Z" },
  { streamId: "den-pc", deviceName: "den-pc", deviceType: "desktop", startedAt: "2026-12-09T02:29:00Z" },
];

describe("streamSlotPrompt", () => {
  it("@req ACCT-STREAM-02[api] lists every device playing, oldest first and preselected, with when it started (in the language's own clock)", () => {
    const prompt = streamSlotPrompt("en", PLAYING, OPTIONS);
    console.info(`[${SUITE}] en ${JSON.stringify(prompt)}`);
    expect(prompt.title).toBe("Already playing on 3 devices");
    expect(prompt.body).toBe("Choose the one to stop, and play here instead.");
    expect(prompt.rows.map((row) => [row.streamId, row.label, row.deviceType, row.since])).toEqual([
      ["den-pc", "den-pc", "desktop", "Playing since 2:29 AM"],
      ["office-pc", "office-pc", "desktop", "Playing since 2:35 PM"],
      ["pixel", "a phone", "mobile", "Playing since 2:36 PM"],
    ]);
    expect(prompt.defaultStreamId).toBe("den-pc");
    expect(prompt.confirm).toBe("Stop and play here");
    expect(prompt.cancel).toBe("Cancel");
  });

  it("@req ACCT-STREAM-02[api] one device playing reads as the plain question", () => {
    const prompt = streamSlotPrompt("en", [PLAYING[1]], OPTIONS);
    console.info(`[${SUITE}] en single ${JSON.stringify(prompt)}`);
    expect(prompt.title).toBe("Already playing on office-pc");
    expect(prompt.body).toBe("Stop it and play here instead?");
    expect(prompt.rows).toHaveLength(1);
    expect(prompt.defaultStreamId).toBe("office-pc");
  });

  it("@req ACCT-STREAM-02[api] speaks French, Dutch and German (regional tags too), English otherwise", () => {
    const fr = streamSlotPrompt("fr-BE", PLAYING, OPTIONS);
    const nl = streamSlotPrompt("nl", PLAYING, OPTIONS);
    const de = streamSlotPrompt("de-DE", PLAYING, OPTIONS);
    const ja = streamSlotPrompt("ja", PLAYING, OPTIONS);
    for (const [lang, prompt] of Object.entries({ fr, nl, de, ja })) console.info(`[${SUITE}] ${lang} ${JSON.stringify(prompt)}`);
    expect([fr.title, fr.confirm, fr.cancel, fr.rows[0].since, fr.rows[2].label]).toEqual([
      "Déjà en lecture sur 3 appareils",
      "Arrêter et lire ici",
      "Annuler",
      "En lecture depuis 02:29",
      "un téléphone",
    ]);
    expect([nl.title, nl.confirm, nl.cancel, nl.rows[0].since]).toEqual([
      "Speelt al af op 3 apparaten",
      "Stoppen en hier afspelen",
      "Annuleren",
      "Speelt sinds 02:29",
    ]);
    expect([de.title, de.confirm, de.cancel, de.rows[0].since]).toEqual([
      "Wird bereits auf 3 Geräten abgespielt",
      "Beenden und hier abspielen",
      "Abbrechen",
      "Läuft seit 02:29",
    ]);
    expect(streamSlotPrompt("fr", [PLAYING[2]], OPTIONS).title).toBe("Déjà en lecture sur den-pc");
    expect(ja.confirm).toBe("Stop and play here");
  });

  it("@req ACCT-STREAM-02[api] a stream started before today shows its day too", () => {
    const prompt = streamSlotPrompt(
      "en",
      [{ streamId: "old", deviceName: "Den TV", deviceType: "tv", startedAt: "2026-12-08T22:10:00Z" }],
      OPTIONS,
    );
    console.info(`[${SUITE}] yesterday ${JSON.stringify(prompt.rows)}`);
    expect(prompt.rows[0].since).toBe("Playing since Tue, Dec 8, 10:10 PM");
  });
});
