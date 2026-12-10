/**
 * The narrowest a Badger or Parrot window gets (UX-TOP-04): every page lays out at 800 px, and the top bar fits itself
 * to whatever width the window has. A tiling window manager may still squeeze a window under it; the pages then keep
 * laying out at the window's own width rather than at a wider minimum the window does not have.
 */
export const DESKTOP_WINDOW_MIN_WIDTH = 800;
