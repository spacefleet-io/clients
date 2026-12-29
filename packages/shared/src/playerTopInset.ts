/**
 * Where the player's top row (back, title, track buttons) starts, from the top of the frame (PLAY-OVL-01): the same
 * distance below the visible picture as the row keeps from its sides.
 *
 * A film wider than the screen has black bars above and below. Over a thin bar the row would straddle the bar's edge and
 * read as touching the top of the picture, so the inset is measured from the picture. A bar tall enough for the whole
 * row holds it: the row stays at the top of the frame. `tog4in1.lua` (`sf_fit_controls`) applies the same rule on the
 * desktop. All lengths share one unit; `videoWidth` / `videoHeight` only give the shape, 0 or missing while unknown.
 */
export const playerTopInset = ({ frameWidth, frameHeight, videoWidth, videoHeight, inset, rowHeight }: {
  frameWidth: number;
  frameHeight: number;
  videoWidth: number | undefined;
  videoHeight: number | undefined;
  inset: number;
  rowHeight: number;
}): number => {
  if (!videoWidth || !videoHeight) return inset;
  const bar = (frameHeight - (frameWidth * videoHeight) / videoWidth) / 2;
  return bar <= 0 || bar >= inset + rowHeight ? inset : Math.round(bar + inset);
};
