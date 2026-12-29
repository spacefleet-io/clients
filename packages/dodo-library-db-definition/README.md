# @space/dodo-library-db-definition

Dodo's book **library DB definition**: the SQLite tables inside the encrypted library snapshot that Dodo publishes
through `/library/*` with `x-space-app: dodo`.

- `migrations.ts`: the tables, as plain SQL steps any SQLite driver can run, and the `PRAGMA user_version` they reach.
- `ops.ts`: the changes a device publishes, and the one SQL generator every device applies them with.

A book's file is stored whole, cut into 1 MiB pieces, each sealed on its own; `book_file_chunks` maps a byte offset to
the stored object holding it. No network and no crypto here: `@space/library-db-runtime/snapshotTransport` publishes
and opens the snapshot.

Tests: `bun run --cwd packages/dodo-library-db-definition test`
