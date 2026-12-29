// While an upload can move, the phone keeps it going in the background behind a progress notification. Waiting for
// Wi-Fi, for the user or for a long-gone network does not justify holding the phone awake: the queue is on disk and
// carries on when the app is opened.
import type { UploadSnapshot } from "./queue";

const OFFLINE_KEEP_MS = 10 * 60_000;

export type UploadProgress = { done: number; total: number; percent: number };
export type UploadNotice = { channel: string; title: string; text: string };

/** The imports that are moving or waiting for a connection, as one progress; null when nothing is. */
export const uploadProgress = (snapshot: UploadSnapshot<unknown, unknown>): (UploadProgress & { offline: boolean }) | null => {
  const active = snapshot.batches.filter((batch) => !batch.ended && (batch.hold === null || batch.hold === "connection"));
  if (!active.length) return null;
  const sum = (pick: (batch: (typeof active)[number]) => number) => active.reduce((total, batch) => total + pick(batch), 0);
  const bytes = sum((batch) => batch.bytes);
  return {
    done: sum((batch) => batch.done),
    total: sum((batch) => batch.total),
    percent: bytes > 0 ? Math.floor((sum((batch) => batch.sentBytes) / bytes) * 100) : 0,
    offline: active.every((batch) => batch.hold === "connection"),
  };
};

/** Drives the notification from the queue's snapshots. `stop` takes it away. */
export const createBackgroundKeeper = (
  phone: { show: (notice: UploadNotice, percent: number) => void; hide: () => void },
  describe: (progress: UploadProgress) => UploadNotice
) => {
  let shown: string | null = null;
  let givingUp: ReturnType<typeof setTimeout> | null = null;
  let gaveUp = false;

  const hide = () => {
    if (shown === null) return;
    shown = null;
    phone.hide();
  };
  const cancelGivingUp = () => {
    if (givingUp) clearTimeout(givingUp);
    givingUp = null;
    gaveUp = false;
  };

  return {
    update: (snapshot: UploadSnapshot<unknown, unknown>) => {
      const progress = uploadProgress(snapshot);
      if (!progress) {
        cancelGivingUp();
        return hide();
      }
      if (!progress.offline) cancelGivingUp();
      else if (gaveUp) return;
      else givingUp ??= setTimeout(() => {
        gaveUp = true;
        hide();
      }, OFFLINE_KEEP_MS);
      const notice = describe(progress);
      const text = JSON.stringify([notice, progress.percent]);
      if (text === shown) return;
      shown = text;
      phone.show(notice, progress.percent);
    },
    stop: () => {
      cancelGivingUp();
      hide();
    },
  };
};
