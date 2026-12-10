// UX-NOTICE-04 / UX-NOTICE-12: the phone's notice tab on the right edge, floating over every tab page as on Badger's
// phone, a line at rest and a tab with the bell and the unread number when something is unread; it opens the history
// sheet (`MobileNoticeBell`), in Parrot's own colours. Parrot's phone has no page of its own for devices, payments or
// storage: every entry's button opens Settings, where the account is, as Parrot desktop opens Settings ▸ Account.
import React from "react";
import { MobileNoticeBell } from "@space/mobile-shell/notice-bell";
import { useParrotNoticeHistory } from "../state/notices";

export const ParrotNoticeBell = ({ onOpenSettings }: { onOpenSettings: () => void }) => {
  const history = useParrotNoticeHistory();
  return (
    <MobileNoticeBell
      history={history}
      onOpenTarget={(target) => {
        console.info("notify.history.open", JSON.stringify({ target }));
        onOpenSettings();
      }}
    />
  );
};
