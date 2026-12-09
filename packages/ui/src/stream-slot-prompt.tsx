/**
 * ACCT-STREAM-02, drawn the same way in every app with a React window (Badger desktop, Parrot desktop, Badger and
 * Parrot web players), in the design of the desktop update modal (`PromptModal`, shared with `DesktopUpdatePrompt`).
 *
 * At the limit: "Already playing on {count} devices. Choose the one to stop, and play here instead." with every
 * device playing on the profile and app, oldest first and preselected, as a radio list (arrow keys move, Enter
 * confirms); "Stop and play here" stops the chosen one (`{ stop: streamId }`), Cancel (also Escape, outside, ×)
 * changes nothing. After another device took this one's place: "Playing on {device} now" with one Close button.
 * Every text comes from `@space/stream-slots` (`streamSlotPrompt`, `streamSlotText`), so every player says the same.
 *
 * `useStreamSlotState(gate)` follows a `StreamSlotGate` running in the same window; Parrot desktop, whose gate runs in
 * main, passes the state it mirrors over IPC instead. `useSessionStreamSlotGate` is the web players' one gate per
 * signed-in profile in a tab.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Globe, Monitor, MonitorSmartphone, Smartphone, Tv } from "lucide-react";
import {
  createStreamSlotsClient,
  StreamSlotGate,
  streamSlotPrompt,
  streamSlotText,
  type PlayingOnDevice,
  type StreamApp,
  type StreamSlotAnswer,
  type StreamSlotGateState,
} from "@space/stream-slots";
import { Button } from "./button";
import { PromptModal } from "./prompt-modal";
import { cn } from "./utils";

export const useStreamSlotState = (gate: Pick<StreamSlotGate, "subscribe" | "getState">): StreamSlotGateState =>
  useSyncExternalStore(gate.subscribe, gate.getState, gate.getState);

export type SessionStreamSlotGateOptions = {
  app: StreamApp;
  apiBaseUrl: string;
  token: string;
  /** The profile that plays; null = the account's main profile (the server's default). */
  profileId: string | null;
};

/**
 * One `StreamSlotGate` for this signed-in session and profile (ACCT-STREAM-01..04): a new one when the token or the
 * profile changes, and the old one gives its place back (as does the last one when the screen unmounts). The player
 * stops when the state turns `takenOver`.
 */
export const useSessionStreamSlotGate = ({ app, apiBaseUrl, token, profileId }: SessionStreamSlotGateOptions): StreamSlotGate => {
  const gate = useMemo(
    () =>
      new StreamSlotGate({
        client: createStreamSlotsClient({ baseUrl: apiBaseUrl, getToken: () => token }),
        app,
        getProfileId: () => profileId,
        log: (event, fields) => console.info(`[stream-slot] ${event}`, fields),
      }),
    [app, apiBaseUrl, token, profileId]
  );
  useEffect(() => () => void gate.release(), [gate]);
  return gate;
};

export type StreamSlotPromptProps = {
  state: StreamSlotGateState;
  language: string;
  /** The app's own "Close" label, for the taken-over notice. */
  closeLabel: string;
  onAnswer: (answer: StreamSlotAnswer) => void;
  onDismiss: () => void;
};

const DEVICE_ICONS: Readonly<Record<string, typeof Monitor>> = { desktop: Monitor, mobile: Smartphone, tv: Tv, web: Globe };

/** The device's icon in the list: computer, phone, TV, browser, else the generic "any device" one. */
const deviceIcon = (deviceType: string | null): typeof Monitor => DEVICE_ICONS[deviceType ?? ""] ?? MonitorSmartphone;

export function StreamSlotPrompt({ state, language, closeLabel, onAnswer, onDismiss }: StreamSlotPromptProps) {
  if (state.kind === "asking") {
    // A stale pick re-opens the question with a fresh list: a new key starts it over on the new oldest device.
    const key = state.playingOn.map((device) => device.streamId).join(",");
    return <StreamSlotPicker key={key} playingOn={state.playingOn} language={language} onAnswer={onAnswer} />;
  }
  if (state.kind !== "takenOver") return null;
  return <TakenOverNotice title={streamSlotText(language, "playingElsewhere", state.device)} closeLabel={closeLabel} onDismiss={onDismiss} />;
}

function StreamSlotPicker({ playingOn, language, onAnswer }: { playingOn: PlayingOnDevice[]; language: string; onAnswer: (answer: StreamSlotAnswer) => void }) {
  const prompt = useMemo(() => streamSlotPrompt(language, playingOn), [language, playingOn]);
  const [selected, setSelected] = useState<string | null>(prompt.defaultStreamId);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    console.info("[stream-slot] prompt shown", { devices: prompt.rows.map((row) => `${row.streamId}:${row.deviceType ?? "?"}`), preselected: prompt.defaultStreamId });
  }, [prompt]);
  const confirm = (): void => {
    console.info("[stream-slot] prompt answered", { stop: selected });
    onAnswer(selected === null ? "playHere" : { stop: selected });
  };
  const cancel = (): void => {
    console.info("[stream-slot] prompt cancelled");
    onAnswer("cancel");
  };
  const footer = (
    <>
      <Button type="button" variant="outline" size="sm" onClick={cancel} data-testid="stream-slot-cancel">
        {prompt.cancel}
      </Button>
      <Button ref={confirmRef} type="button" size="sm" onClick={confirm} data-testid="stream-slot-confirm">
        {prompt.confirm}
      </Button>
    </>
  );
  return (
    <PromptModal
      testId="stream-slot-prompt"
      icon={MonitorSmartphone}
      title={prompt.title}
      message={prompt.body}
      messageTestId="stream-slot-message"
      closeLabel={prompt.cancel}
      initialFocus={confirmRef}
      onDismiss={cancel}
      footer={footer}
    >
      <div role="radiogroup" aria-label={prompt.title} className="flex flex-col gap-2">
        {prompt.rows.map((row) => {
          const checked = row.streamId === selected;
          const Icon = deviceIcon(row.deviceType);
          return (
            <label
              key={row.streamId}
              data-testid="stream-slot-row"
              data-stream-id={row.streamId}
              data-selected={checked}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring",
                checked ? "border-primary" : "border-input hover:bg-muted/50"
              )}
            >
              <input
                type="radio"
                name="stream-slot-device"
                value={row.streamId}
                checked={checked}
                className="sr-only"
                onChange={() => setSelected(row.streamId)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  confirm();
                }}
              />
              <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border border-primary">
                {checked ? <span className="size-2.5 rounded-full bg-primary" /> : null}
              </span>
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-foreground">{row.label}</span>
                <span className="text-xs text-muted-foreground">{row.since}</span>
              </span>
            </label>
          );
        })}
      </div>
    </PromptModal>
  );
}

function TakenOverNotice({ title, closeLabel, onDismiss }: { title: string; closeLabel: string; onDismiss: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  return (
    <PromptModal
      testId="stream-slot-prompt"
      icon={MonitorSmartphone}
      title={title}
      closeLabel={closeLabel}
      initialFocus={closeRef}
      onDismiss={onDismiss}
      footer={
        <Button ref={closeRef} type="button" variant="outline" size="sm" onClick={onDismiss} data-testid="stream-slot-close">
          {closeLabel}
        </Button>
      }
    />
  );
}
