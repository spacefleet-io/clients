/**
 * ACCT-STREAM-02 in a desktop app whose gate runs in the main process (`@space/stream-slots/desktop`; Parrot and
 * Dodo): the shared prompt over the state main sends, with the answers going back over the app's bridge.
 */
import { useEffect, useState } from "react";
import type { StreamSlotAnswer, StreamSlotGateState } from "@space/stream-slots";
import { StreamSlotPrompt } from "./stream-slot-prompt";

/** What the prompt needs of the app's window bridge. */
export type StreamSlotBridge = {
  getStreamState: () => Promise<StreamSlotGateState>;
  onStreamState: (listener: (state: StreamSlotGateState) => void) => () => void;
  streamAnswer: (answer: StreamSlotAnswer) => Promise<void>;
  streamDismiss: () => Promise<void>;
};

export function DesktopStreamSlotPrompt({ bridge, language, closeLabel }: { bridge: StreamSlotBridge; language: string; closeLabel: string }) {
  const [state, setState] = useState<StreamSlotGateState>({ kind: "idle" });
  useEffect(() => {
    // An event is always newer than the answer to the first question.
    let told = false;
    const stop = bridge.onStreamState((next) => {
      told = true;
      setState(next);
    });
    void bridge.getStreamState().then(
      (first) => {
        if (!told) setState(first);
      },
      () => undefined
    );
    return () => {
      told = true;
      stop();
    };
  }, [bridge]);
  return (
    <StreamSlotPrompt
      state={state}
      language={language}
      closeLabel={closeLabel}
      onAnswer={(answer) => void bridge.streamAnswer(answer)}
      onDismiss={() => void bridge.streamDismiss()}
    />
  );
}
