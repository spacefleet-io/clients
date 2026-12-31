// The edges of Parrot's pushed pages (album, artist, playlist): the shared ones with Parrot's word for "back".
import React from "react";
import { useTranslation } from "@space/mobile-shell/i18n";
import { PhonePageBackButton } from "@space/mobile-shell/phone-app/page-back";

export { PAGE_BACK_ROW, usePageBottom, usePageTop } from "@space/mobile-shell/phone-app/page-back";

export const PageBackButton = ({ onPress }: { onPress: () => void }) => {
  const { t } = useTranslation();
  return <PhonePageBackButton label={t("parrot.nav.back")} onPress={onPress} />;
};
