import { createContext, useContext } from "react";

/** Whether the main page around a component is the one on screen: `MobileTabPager` keeps every page mounted. */
export const PageShownContext = createContext(true);

/** True outside the pager: a screen of its own is on screen as long as it is mounted. */
export const usePageShown = (): boolean => useContext(PageShownContext);
