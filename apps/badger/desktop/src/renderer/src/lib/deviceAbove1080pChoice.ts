/**
 * Renderer access to THIS computer's answer about videos above 1080p on the Standard plan (INGS-QUAL-06): ask at each
 * import, always add a 1080p version, or never. The value lives in main (`<userData>/device-settings.json`).
 */
import { useCallback, useEffect, useState } from "react";
import { rendererLogger } from "@/logger";
import type { Above1080pChoice } from "../../../shared/above1080pChoice";

const log = rendererLogger.child({ scope: "above-1080p-choice" });

/** `value`: undefined = no device-settings bridge (web build / tests), null = still loading, else this computer's value. */
export const useDeviceAbove1080pChoice = (source: string) => {
  const [value, setValue] = useState<Above1080pChoice | null | undefined>(() =>
    window.sf?.deviceSettings?.getAbove1080pChoice ? null : undefined,
  );

  useEffect(() => {
    const bridge = window.sf?.deviceSettings;
    if (!bridge?.getAbove1080pChoice) return;
    let cancelled = false;
    bridge
      .getAbove1080pChoice()
      .then((stored) => {
        if (!cancelled) setValue(stored);
      })
      .catch((err: unknown) => {
        log.error({ source, err: String(err) }, "above-1080p-choice.read-failed");
      });
    return () => {
      cancelled = true;
    };
  }, [source]);

  const set = useCallback(
    (next: Above1080pChoice) => {
      const bridge = window.sf?.deviceSettings;
      if (!bridge?.setAbove1080pChoice) return;
      const previous = value;
      setValue(next);
      log.info({ source, from: previous, to: next }, "above-1080p-choice.change");
      bridge.setAbove1080pChoice(next).catch((err: unknown) => {
        log.error({ source, err: String(err), to: next }, "above-1080p-choice.save-failed");
        setValue(previous);
      });
    },
    [source, value],
  );

  return { value, set };
};
