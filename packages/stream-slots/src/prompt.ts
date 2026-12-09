import type { PlayingOnDevice } from "./contract";
import { playingOldestFirst } from "./gate";
import { deviceLabel, streamSlotLanguage, type StreamSlotLanguage } from "./strings";

/**
 * ACCT-STREAM-02: what the limit question says, the same on every app that can draw it (Badger and Parrot on
 * computers, phones, TVs and the web). Pure: each app draws this model in its own copy of the desktop update dialog
 * (title, body, the list of devices with the oldest selected, "Stop and play here" and "Cancel"), never a native
 * alert. The user's choice goes to `gate.answer({ stop: row.streamId })`. Kodi and Jellyfin cannot draw a list and
 * keep the yes/no texts of `strings.ts`.
 */

type PromptTextKey = "titleOne" | "titleMany" | "bodyOne" | "bodyMany" | "since" | "sinceDay" | "confirm" | "cancel";

/** `{device}`: the device's label; `{count}`: how many play; `{time}` / `{day}`: when it started. */
export const STREAM_SLOT_PROMPT_STRINGS: Readonly<Record<StreamSlotLanguage, Readonly<Record<PromptTextKey, string>>>> = {
  en: {
    titleOne: "Already playing on {device}",
    titleMany: "Already playing on {count} devices",
    bodyOne: "Stop it and play here instead?",
    bodyMany: "Choose the one to stop, and play here instead.",
    since: "Playing since {time}",
    sinceDay: "Playing since {day}, {time}",
    confirm: "Stop and play here",
    cancel: "Cancel",
  },
  fr: {
    titleOne: "Déjà en lecture sur {device}",
    titleMany: "Déjà en lecture sur {count} appareils",
    bodyOne: "L'arrêter et lire ici à la place ?",
    bodyMany: "Choisissez celui à arrêter pour lire ici à la place.",
    since: "En lecture depuis {time}",
    sinceDay: "En lecture depuis {day}, {time}",
    confirm: "Arrêter et lire ici",
    cancel: "Annuler",
  },
  nl: {
    titleOne: "Speelt al af op {device}",
    titleMany: "Speelt al af op {count} apparaten",
    bodyOne: "Daar stoppen en hier afspelen?",
    bodyMany: "Kies welk apparaat stopt, en speel hier af.",
    since: "Speelt sinds {time}",
    sinceDay: "Speelt sinds {day}, {time}",
    confirm: "Stoppen en hier afspelen",
    cancel: "Annuleren",
  },
  de: {
    titleOne: "Wird bereits auf {device} abgespielt",
    titleMany: "Wird bereits auf {count} Geräten abgespielt",
    bodyOne: "Dort beenden und stattdessen hier abspielen?",
    bodyMany: "Gerät zum Beenden auswählen und stattdessen hier abspielen.",
    since: "Läuft seit {time}",
    sinceDay: "Läuft seit {day}, {time}",
    confirm: "Beenden und hier abspielen",
    cancel: "Abbrechen",
  },
  es: {
    titleOne: "Ya se está reproduciendo en {device}",
    titleMany: "Ya se está reproduciendo en {count} dispositivos",
    bodyOne: "¿Detenerlo y reproducir aquí?",
    bodyMany: "Elige cuál detener para reproducir aquí.",
    since: "Reproduciendo desde las {time}",
    sinceDay: "Reproduciendo desde el {day}, {time}",
    confirm: "Detener y reproducir aquí",
    cancel: "Cancelar",
  },
};

/** One device in the list, oldest first. */
export type StreamSlotPromptRow = {
  streamId: string;
  /** The device's own name, else a label for its type (`deviceLabel`). */
  label: string;
  deviceType: string | null;
  /** "Playing since 14:35" (with the day when it started before today). */
  since: string;
  startedAt: string;
};

export type StreamSlotPrompt = {
  title: string;
  body: string;
  rows: StreamSlotPromptRow[];
  /** The row selected when the question opens: the oldest stream. */
  defaultStreamId: string | null;
  confirm: string;
  cancel: string;
};

export type StreamSlotPromptOptions = {
  /** "Today" for the since text; defaults to the current time. */
  now?: Date;
  /** IANA time zone of the times shown; defaults to the device's. */
  timeZone?: string;
};

const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/gu, (whole, key: string) => values[key] ?? whole);

/** The limit question for `playingOn` (the 409 `stream_limit` list or the gate's `asking.playingOn`) in `language`. */
export const streamSlotPrompt = (
  language: string,
  playingOn: readonly PlayingOnDevice[],
  options: StreamSlotPromptOptions = {},
): StreamSlotPrompt => {
  const lang = streamSlotLanguage(language);
  const texts = STREAM_SLOT_PROMPT_STRINGS[lang];
  const zone = options.timeZone ? { timeZone: options.timeZone } : {};
  const time = new Intl.DateTimeFormat(lang, { timeStyle: "short", ...zone });
  const day = new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short", ...zone });
  const dayKey = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...zone });
  const today = dayKey.format(options.now ?? new Date());
  const rows = playingOldestFirst(playingOn).map((device): StreamSlotPromptRow => {
    const started = new Date(device.startedAt);
    const values = { time: time.format(started), day: day.format(started) };
    return {
      streamId: device.streamId,
      label: deviceLabel(lang, device),
      deviceType: device.deviceType,
      since: fill(dayKey.format(started) === today ? texts.since : texts.sinceDay, values),
      startedAt: device.startedAt,
    };
  });
  const one = rows.length === 1;
  return {
    title: one ? fill(texts.titleOne, { device: rows[0].label }) : fill(texts.titleMany, { count: String(rows.length) }),
    body: one ? texts.bodyOne : texts.bodyMany,
    rows,
    defaultStreamId: rows[0]?.streamId ?? null,
    confirm: texts.confirm,
    cancel: texts.cancel,
  };
};
