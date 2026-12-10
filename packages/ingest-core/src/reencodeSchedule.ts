/**
 * INGS-SOURCE-04: how long "Re-encode to fix" takes, per file and in total, once the import runs.
 *
 * Each damaged file is one source job. Its `extract` step re-encodes the video, then encodes the
 * audio tracks (AAC) in the same step, and the engine runs up to the `source` lane cap of those
 * steps at once. So a file's time depends on how many encodes share the CPU while it runs, and the
 * total is the wall time of the lane schedule, not the sum of the files.
 *
 * Pure (no node, no ffmpeg): the renderer runs it over the speeds measured on this computer by
 * `estimateSourceReencode` (`./timestampHealth`).
 */

export type ReencodeWork = {
  id: string;
  durationSeconds: number;
  /**
   * Video encode speed (source seconds per wall second) of one encode while `c` encodes run at
   * once, at index `c - 1`. Measured on this computer; never empty.
   */
  videoSpeeds: readonly number[];
  /** Speed of the audio pass that follows the video, or null when the file has no audio to encode. */
  audioSpeed: number | null;
};

export type ScheduledReencode = {
  id: string;
  /** Seconds after the import starts that this file's encode starts. */
  startSeconds: number;
  finishSeconds: number;
  /** finishSeconds - startSeconds: how long this file's encode takes in the schedule. */
  seconds: number;
};

export type ReencodeSchedule = {
  files: ScheduledReencode[];
  /** Wall time until the last file is encoded. */
  totalSeconds: number;
};

type Running = { work: ReencodeWork; startSeconds: number; videoLeft: number; audioLeft: number };

/**
 * Source seconds per wall second of `job`'s current phase while `count` encodes run: its video at
 * the speed measured for that many encodes (the highest level measured beyond it), else its audio.
 */
const rateOf = (job: Running, count: number): number =>
  job.videoLeft > 0 ? job.work.videoSpeeds[Math.min(count, job.work.videoSpeeds.length) - 1]! : job.work.audioSpeed!;

/**
 * Run the files through `laneCap` lanes in the order given (the order the jobs are queued), each
 * file's video then audio, every encode at the speed measured for the number of encodes running
 * at that moment.
 */
export const scheduleReencodes = (works: readonly ReencodeWork[], laneCap: number): ReencodeSchedule => {
  const lanes = Math.max(1, Math.trunc(laneCap));
  const queue = [...works];
  const running: Running[] = [];
  const done = new Map<string, ScheduledReencode>();
  let now = 0;
  const fillLanes = () => {
    while (running.length < lanes && queue.length > 0) {
      const work = queue.shift()!;
      running.push({
        work,
        startSeconds: now,
        videoLeft: work.durationSeconds,
        audioLeft: work.audioSpeed === null ? 0 : work.durationSeconds,
      });
    }
  };
  fillLanes();
  while (running.length > 0) {
    const count = running.length;
    // Next event: the first encode to finish its current phase (video or audio).
    let step = Number.POSITIVE_INFINITY;
    for (const job of running) {
      step = Math.min(step, (job.videoLeft > 0 ? job.videoLeft : job.audioLeft) / rateOf(job, count));
    }
    now += step;
    for (let index = running.length - 1; index >= 0; index -= 1) {
      const job = running[index]!;
      const progress = step * rateOf(job, count);
      if (job.videoLeft > 0) job.videoLeft = job.videoLeft - progress <= 1e-9 ? 0 : job.videoLeft - progress;
      else job.audioLeft = job.audioLeft - progress <= 1e-9 ? 0 : job.audioLeft - progress;
      if (job.videoLeft === 0 && job.audioLeft === 0) {
        done.set(job.work.id, { id: job.work.id, startSeconds: job.startSeconds, finishSeconds: now, seconds: now - job.startSeconds });
        running.splice(index, 1);
      }
    }
    fillLanes();
  }
  return { files: works.map((work) => done.get(work.id)!), totalSeconds: now };
};
