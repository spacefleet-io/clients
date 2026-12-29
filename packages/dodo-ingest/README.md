# @space/dodo-ingest

Adds book files picked on a computer to the account's encrypted Dodo library (DODO-ADD-01), on Node: the desktop app's
main process, scripts and tests. What the phone needs too is in `@space/dodo-core`; what Parrot needs too is in
`@space/library-import`.

- `library.ts`: a library snapshot as an in-memory SQLite database.
- `publish.ts`: reads the account's latest library and saves changes to it.
- `importer.ts`: one import and the steps each file goes through.
- `importJobs.ts`: those steps on the shared job engine; `importDodoFiles` runs a whole import on an engine of its own.

Tests: `bun run --cwd packages/dodo-ingest test`
