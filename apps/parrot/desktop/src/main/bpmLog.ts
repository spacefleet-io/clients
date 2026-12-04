import type { ParrotMeasuredBpm } from "../shared/ipc";

/**
 * PAR-FIELD-04: the `parrot-main.log` line of a batch of measured tempos about to be kept. The songs measured (with a
 * beat and without) come first, then how many of them change the library, so "with a beat" and "without" add up to the
 * songs they count.
 */
export const bpmKeepLine = (measured: readonly ParrotMeasuredBpm[], changed: number): string => {
  const found = measured.filter((entry) => entry.bpm !== null).length;
  return `[bpm] measured ${measured.length} song(s) (${found} with a beat, ${measured.length - found} without); keeping the ${changed} whose tempo changes`;
};
