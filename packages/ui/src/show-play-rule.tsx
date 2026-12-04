/**
 * LIB-DETAIL-01: the profile's "Play button on a show" setting, folded under Settings' "More options" on the desktop
 * and the web player (the phone and the TV draw their own). "Continue where I left off" (the default) or "In show
 * order"; the words come from `showPlayRuleTexts` in `@space/shared/profileSettings` (REL-FAM-02).
 */
import { SHOW_PLAY_RULES, type ShowPlayRule } from "@space/shared/showPlayEpisode";
import type { showPlayRuleTexts } from "@space/shared/profileSettings";

import { cn } from "./utils";

export type ShowPlayRuleTexts = (typeof showPlayRuleTexts)["en"];

export type ShowPlayRuleSettingProps = {
  value: ShowPlayRule;
  onChange: (next: ShowPlayRule) => void;
  texts: ShowPlayRuleTexts;
  /** Open "More options" from the start (tests, a deep link). */
  defaultOpen?: boolean;
};

export const ShowPlayRuleSetting = ({ value, onChange, texts, defaultOpen }: ShowPlayRuleSettingProps) => (
  <details className="flex flex-col gap-2" data-testid="settings-more-options" open={defaultOpen}>
    <summary className="cursor-pointer text-sm text-muted-foreground">{texts.moreOptions}</summary>
    <div className="mt-3 flex flex-col gap-2" data-testid="settings-show-play-rule">
      <p className="text-sm font-medium">{texts.title}</p>
      <p className="text-sm text-muted-foreground">{texts.description}</p>
      <div role="radiogroup" aria-label={texts.title} className="grid gap-2">
        {SHOW_PLAY_RULES.map((rule) => {
          const selected = rule === value;
          return (
            <button
              key={rule}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`show-play-rule-${rule}`}
              onClick={() => onChange(rule)}
              className={cn(
                "flex w-full items-center gap-2 rounded-xl border p-3 text-left text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-primary bg-primary/10" : "border-border hover:bg-muted/40"
              )}
            >
              <span
                aria-hidden
                className={cn("flex h-4 w-4 items-center justify-center rounded-full border", selected ? "border-primary" : "border-muted-foreground")}
              >
                {selected ? <span className="h-2 w-2 rounded-full bg-primary" /> : null}
              </span>
              {texts[rule]}
            </button>
          );
        })}
      </div>
    </div>
  </details>
);
