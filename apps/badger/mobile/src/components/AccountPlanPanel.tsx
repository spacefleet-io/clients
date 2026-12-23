import React, { useMemo } from "react";
import { MobileAccountPlanPanel, type MobileAccountPlanPanelProps } from "@space/mobile-shell/account-plan-panel";
import { useLibraryActions } from "../store/library";

/** The shared plan panel with what each of Badger's titles takes, on the phone and the TV (STOR-USE-01). */
export const AccountPlanPanel = (props: Omit<MobileAccountPlanPanelProps, "byTitle">) => {
  const { getStorageByTitle } = useLibraryActions();
  const byTitle = useMemo(() => ({ appId: "badger", load: getStorageByTitle }) as const, [getStorageByTitle]);
  return <MobileAccountPlanPanel {...props} byTitle={byTitle} />;
};
