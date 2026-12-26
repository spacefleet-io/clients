import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** How long a tap is ignored after the rows moved: a finger already on its way down still aims at the old layout. */
const ROW_SHIFT_GUARD_MS = 500;

/**
 * Cast devices and TVs join an open list as they are found and push the rows down under the finger (INTG-CAST-02).
 * Returns a wrapper that drops a press made just after the rows moved.
 *
 * `listed` names what the caller lists: the rows moved when it changes, not when the same devices are published again.
 * `shiftedAt` belongs to the sheet and is shared by everything listed in it, since a row added above moves the ones below.
 */
export const useRowShiftGuard = (listed: string, shiftedAt: RefObject<number>) => {
  const previous = useRef(listed);
  useLayoutEffect(() => {
    if (previous.current === listed) return;
    previous.current = listed;
    shiftedAt.current = Date.now();
  }, [listed, shiftedAt]);

  return useCallback(
    (press: () => void) => {
      const sinceMs = Date.now() - shiftedAt.current;
      if (sinceMs < ROW_SHIFT_GUARD_MS) {
        console.info("cast.picker.tap_ignored", JSON.stringify({ sinceMs }));
        return;
      }
      press();
    },
    [shiftedAt],
  );
};
