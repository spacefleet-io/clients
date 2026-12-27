import type { Above1080pTitle } from "@space/shared/above1080p";

const two = (n: number) => String(n).padStart(2, "0");

/** ACCT-PLAN-09: the titles holding a video above 1080p, with the episodes concerned for a show. */
export function Above1080pList({ titles }: { titles: ReadonlyArray<Above1080pTitle> }) {
  return (
    <ul
      data-testid="above-1080p-list"
      className="max-h-60 space-y-1 overflow-y-auto rounded-md border border-border bg-muted/20 px-3 py-2 text-xs"
    >
      {titles.map(({ id, title, episodes }) => (
        <li key={id}>
          <span className="font-medium text-foreground">{title}</span>
          {episodes.length > 0 ? (
            <span className="text-muted-foreground">
              {" "}
              {episodes.map(({ season, episode }) => `S${two(season)}E${two(episode)}`).join(", ")}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
