# @space/dodo-core

What every Dodo app shares and no platform decides (REL-FAM-02). No Node or browser API here, so the phone reads a book
file with the same code as the computer.

- `zip.ts`: reads one file out of a ZIP through ranged reads, without loading the archive.
- `epub.ts`: what an EPUB says about itself (title, authors, series, cover...), and whether its shop locked it.
- `bookOps.ts`: a book's ids, and the library ops that add it.
- `assets/`: the mascot.

Tests: `bun run --cwd packages/dodo-core test`
