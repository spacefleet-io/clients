import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { Button, LanguageSelect } from "@space/ui";
import { CLIENT_UI_LANGUAGES } from "@space/shared";
import type { TitleLanguageTexts } from "@space/shared/titleLanguage";
import { TitleLanguageChoice } from "@space/ui/title-language";
import { useAccountTitleLanguage } from "@/lib/useAccountTitleLanguage";
import { useClientSettings } from "@/lib/settings/useClientSettings";
import { SettingField, SettingPanel } from "../kit";

export default function GeneralSection() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { config, updateSetting } = useClientSettings();
  const { option: titleOption, setOption: setTitleOption } = useAccountTitleLanguage();

  return (
    <div className="space-y-4">
      <SettingField label={t("settings.ui.language")} htmlFor="uiLang">
        <LanguageSelect
          id="uiLang"
          testId="settings-ui-language"
          ariaLabel={t("settings.ui.language")}
          value={config.uiLanguage}
          languages={CLIENT_UI_LANGUAGES}
          onChange={(code) => updateSetting("uiLanguage", code)}
        />
      </SettingField>

      {/* ACCT-PROF-03: one option for the whole account (`title_language_v2`); changing it fetches the other set in the background. */}
      <SettingField label={t("titleLanguage.settingTitle")} hint={t("titleLanguage.settingDescription")}>
        <div data-testid="settings-title-language">
          <TitleLanguageChoice
            texts={t("titleLanguage", { returnObjects: true }) as TitleLanguageTexts}
            ariaLabel={t("titleLanguage.settingTitle")}
            value={titleOption}
            onChange={(next) => void setTitleOption(next)}
          />
        </div>
      </SettingField>

      <SettingPanel>
        <Button
          type="button"
          variant="ghost"
          className="w-full justify-between px-0 text-left text-foreground hover:bg-transparent"
          onClick={() => navigate("/home?edit=1&returnTo=settings")}
        >
          <span className="inline-flex items-center gap-2 font-semibold">
            <Pencil className="h-4 w-4 text-primary" />
            {t("settings.ui.editHomeLayout")}
          </span>
        </Button>
      </SettingPanel>
    </div>
  );
}
