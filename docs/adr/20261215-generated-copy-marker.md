# The markdown copy carries a marker and a hash

- **Status:** accepted
- **Date:** 2026-12-15

## Context

Athena writes a read only markdown copy of tasks, lists and deeds, so
Obsidian, Bases and every wikilink keep working. No note may have two
writers. Someone may still edit a copy by mistake. The next export wipes the
edit. The tasks-in-SQLite ADR says the exporter logs each
such edit. Athena also needs to remove the copy of a deleted row.

## Decision

Each copy has a `generated` property, second after `kind`. Its value
says `read only copy of the tasks database`, then a comma and 12 hex
digits. The digits are a SHA-1 hash of the note text without that line.

- **Edit check.** A copy whose hash no longer fits has an edit in it. The write
  replaces it and lists it in `edited`.
- **Delete.** The write removes a stale note only when it has the
  marker. A note with no marker is never deleted.
- **Adopt.** The first run meets the original notes, which have no
  marker. The write leaves them and lists them in `unmarked`, until the
  caller passes `adopt`. A hand-written note is never overwritten by
  accident.
- **Same text.** The marker holds no time. An unchanged row gives the
  same text, so the write skips the file and LiveSync sees no change.
- **Import.** The import ignores `generated`, so a copy imports back to
  the same fields.
- **Subpath.** File access sits behind `./vault`, as the driver sits
  behind `./sqlite`. The app's bundle never pulls in Node modules.

### Options we rejected

- **A timestamp in the marker.** Every export would rewrite every note
  and LiveSync would carry them all each time.
- **No hash.** A hand edit would then look like a data change, and the
  exporter could not log it.
- **A state file of what we wrote.** This is one more file to lose and keep
  in step. The hash needs none.
- **Delete any note in the three folders.** One bad export could erase a
  note someone wrote by hand.

## Consequences

- Obsidian reformatting a copy reads as an edit. The log says so and
  the next export restores the text.
- A link to a deleted row keeps its name, so Obsidian shows it unresolved.
  The old notes did the same when a task note went away.
- The write skips a symlink in its way. A linked folder makes the write
  fail.
- A property order in the copy follows the export, not the old note. The
  first export rewrites each original once.
- The code names three folders: `Tasks/`, `Tasks/Lists/` and `Deeds/`.
  A later move to `Dock/` changes one constant.
