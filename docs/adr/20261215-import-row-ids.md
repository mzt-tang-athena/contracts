# Import row ids come from the note's path

- **Status:** accepted
- **Date:** 2026-12-15
- **Amends:** 20261214-task-row-shape, 20261214-task-sync-core

## Context

Athena loads the first task state from the vault notes. Two runs of
that import must give the same rows and never double them.

Two earlier rules touch the id. The row shape ADR says an id means
nothing. A file name cannot make it, because a rename would change it.
The sync core gives the next repeat the id
`nextRepeatId(parent id, next due)`, so two devices that tick one
repeat make one next row.

The vault already holds those next occurrences as notes. Take a repeat
that someone ticked before the move. Its next note has a path id. The
core looks for the next row by the other id. An untick then misses the
imported row and leaves two open copies. A second tick makes a third.

## Decision

An imported row takes an id from the note's vault-relative path. After
the import the id is opaque, so a later rename changes nothing.

- **Path id.** The first 20 hex digits of the SHA-1 of the path, such as
  `Dock/Buy milk.md`. The same note gives the same id on every run.
- **Repeat id.** A note with a `recurrence previous` link and a `due`
  takes `nextRepeatId(predecessor id, due)`. The core then finds it.
- **Fallback.** A cycle, or a sibling with the same predecessor and
  due, keeps its path id. No two rows share an id.
- **Rerun.** The import adds notes that have no row and keeps every row
  it has. It never overwrites an edit made in the database.
- **Names.** A second note with a name that another note holds fails.
  A wikilink cannot tell the two apart.

### Options we rejected

- **Random ids.** A second import would double every row.
- **A path id for every note.** This is simpler. It breaks untick and a
  second tick for the 21 live repeats that already have a next note.
- **Teach untick to find the next row by its link.** This also fixes
  those repeats. The sync core would change, and two other tickets
  build on it. We left the core alone.
- **An update mode that rewrites rows from the notes.** Nothing needs one.
  The import runs once, on a vault that then stops being the truth.

## Consequences

- The import is safe to run again on the same notes.
- A repeat's id depends on its predecessor and its due. Change that due
  in the notes and run the import again, and it adds a second row.
  The import runs once, at the move.
- The import needs the whole vault. A link resolves only to a note in
  the batch. Otherwise it stays in `extra` as a link with no target.
- A moved note gets a new id. This only matters before the move.
- An exported copy sits under `Tasks/` and `Deeds/`, so its path ids
  differ from the first import. Rebuilding the database from the copy
  would give new ids. The way back is the nightly backup of the
  database file.
