// The words of an import on a phone (INGS-PHONE-01). Every library app takes the general ones from the computer's own
// texts and brings what a phone alone says ("Waiting for Wi-Fi") under its own name.
import { formatLocalizedStorage } from "@space/shared/format";
import { pluralCategory } from "@space/shared/pluralRules";
import type { ImportWords } from "./importCard";

type Tree = { [key: string]: string | Tree };
type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The computer's texts (`import.*`, `jobs.*`) as i18next reads them: nested, for the app to put under `shell.` so they
 * never collide with the phone shell's own keys, and with i18next's `{{name}}` placeholders for the desktop's `{name}`.
 */
export const shellTree = (flat: Record<string, string>): Tree => {
  const root: Tree = {};
  for (const [key, text] of Object.entries(flat)) {
    const path = key.split(".");
    let node = root;
    for (const part of path.slice(0, -1)) node = (node[part] ??= {}) as Tree;
    node[path[path.length - 1]!] = text.replace(/\{(\w+)\}/g, "{{$1}}");
  }
  return root;
};

export const countedWords = ({ t, language }: { t: Translate; language: string }) => ({
  /** A `shell.` text counted on `n`; `on` picks its plural by another number ("2 of 10 songs"). */
  many: (key: string, n: number, values: Record<string, string | number> = {}, on = n) =>
    t(`shell.${key}.${pluralCategory(language, on) === "one" ? "one" : "other"}`, { n, ...values }),
  size: (bytes: number) => formatLocalizedStorage(bytes, language),
});

export const importWordsOf = ({
  t,
  language,
  own,
  retry,
  reasonOf,
  fileOf,
}: {
  t: Translate;
  language: string;
  /** Where the app keeps its phone words: "parrot.addMusic". */
  own: string;
  retry: string;
  reasonOf: (error: string) => string;
  fileOf?: ImportWords["fileOf"];
}): ImportWords => {
  const { many, size } = countedWords({ t, language });
  return {
    added: (count) => many("jobs.counts.added", count),
    alreadyThere: (count) => many("jobs.counts.skipped", count),
    failed: (count) => many("jobs.counts.failed", count),
    uploading: ({ done, total, sentBytes, bytes }) => t("shell.import.uploading", { done, total, doneSize: size(sentBytes), totalSize: size(bytes) }),
    publishing: t("shell.import.publishing"),
    holds: {
      wifi: t(`${own}.holdWifi`),
      connection: t(`${own}.holdConnection`),
      quota: t(`${own}.holdQuota`),
      paused: t(`${own}.holdPaused`),
      "sign-in": t(`${own}.holdSignIn`),
    },
    reasonOf,
    fileOf,
    reason: (reason, count) => many(`jobs.reason.${reason}`, count),
    useMobileData: t(`${own}.useMobileData`),
    retry,
    remove: t("shell.jobs.remove"),
    stop: t("shell.jobs.cancel"),
    stopTitle: t(`${own}.stopTitle`),
    stopBody: t(`${own}.stopBody`),
    stopKeep: t(`${own}.stopKeep`),
    stopConfirm: t(`${own}.stopConfirm`),
  };
};
