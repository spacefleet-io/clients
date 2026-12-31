export type PictureSize = { width: number; height: number };

/** The share of a picture that may be cut off for it to fill its frame: more takes letters off the title of a cover. */
const LARGEST_CUT = 0.05;

/** Whether `picture` is shown whole in `frame`, because filling the frame would cut too much off it (DODO-LIB-05). */
export const showsWhole = (picture: PictureSize, frame: PictureSize): boolean => {
  const across = picture.width * frame.height;
  const down = picture.height * frame.width;
  return Math.min(across, down) < Math.max(across, down) * (1 - LARGEST_CUT) && Math.min(across, down) > 0;
};
