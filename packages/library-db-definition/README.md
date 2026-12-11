# @space/library-db-definition

Shared **library DB definition** package.

## Scope
- Canonical DB schema definitions (`schema.ts`).
- Schema/bootstrap migrations (`migrations.ts`).
- The table-to-file manifest (`manifest.ts`) that mobile and desktop both build their per-file DDL from (`ensureLibrarySchemaAsync` for mobile).
- Pure DB helper utilities (for example op compaction in `opCompaction.ts`).

## Non-goals
- No runtime client orchestration (open/sync/publish/state machine).
- No platform-specific sqlite driver wiring.

Use `@space/library-db-runtime` for runtime DB behavior.

## Tests
- `bun run --cwd packages/library-db-definition test`
