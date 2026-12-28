import type { TFunction } from "i18next";

/** "about 25 minutes", "about 1 h 05 min", "less than a minute". */
export const formatReencodeDuration = (seconds: number, t: TFunction): string => {
  if (seconds < 60) return t("ingestion.brokenTimestamps.lessThanMinute");
  const minutes = Math.ceil(seconds / 60);
  const time =
    minutes < 60
      ? t("ingestion.brokenTimestamps.minutes", { count: minutes })
      : t("ingestion.brokenTimestamps.hoursMinutes", {
          hours: Math.floor(minutes / 60),
          minutes: String(minutes % 60).padStart(2, "0"),
        });
  return t("ingestion.brokenTimestamps.about", { time });
};
