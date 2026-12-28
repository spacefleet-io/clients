/**
 * INGS-QUAL-06: what THIS computer does with a video above 1080p on the Standard plan. It is a setting of the computer
 * and not of the account, because making the 1080p version costs this computer's time.
 *  - "ask": the import asks each time (the default);
 *  - "add": it also makes a 1080p version, without asking;
 *  - "without": it imports the original only, without asking.
 */
export const ABOVE_1080P_CHOICES = ["ask", "add", "without"] as const;

export type Above1080pChoice = (typeof ABOVE_1080P_CHOICES)[number];

export const isAbove1080pChoice = (value: unknown): value is Above1080pChoice =>
  ABOVE_1080P_CHOICES.some((choice) => choice === value);
