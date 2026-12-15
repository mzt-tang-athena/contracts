---
title: Schemas import vault notes into rows and export rows to notes
created: 2026-12-15
priority: high
assignee: omp
pr: 35
depends: [20261214-task-sync-core]
---

## Spec
Pair ticket: monkey-tasks `20261214-task-import-and-export`. Athena loads
the first state with the import and writes the Obsidian copy with the
export. Both run on Node and ride the sync core.

- Import maps note files to rows by `kind`, in any folder. It never
  writes a note.
- One id rule. Two imports merge and never double.
- A link with no target stays in `extra`. A pull may bring a link
  before its target.
- Export writes `Tasks/`, `Tasks/Lists/` and `Deeds/` with the same file
  names, so every wikilink resolves. A `generated` marker says read only.
- File-system code sits behind its own subpath, as `./sqlite` does.
- `TickOptions.parent` requires `completed`, as its doc and the untick
  guard say.
- A live round trip on `~/vault/main`, read only. It skips when the
  vault is absent and fails on any loss.

## Acceptance
- [x] Round trip of the live work notes: fields and bodies equal
- [x] Import twice gives the same rows and no new changes
- [x] Each failing note lists with its error
- [x] The main entry pulls in no Node module

## Outcome
Contracts PR 35 ships `@mzt-tang-athena/schemas` 0.10.0. The app keeps
its old pin until a ticket needs the shapes.

- `planImport`, `loadPlan` and `importNotes` map notes to rows. They
  never write a note. A rerun keeps every row it has.
- Ids hash the note's path. A repeat's next note takes `nextRepeatId`
  instead, so untick finds it. ADR `20261215-import-row-ids`.
- `exportNotes` renders live rows to `Tasks/`, `Tasks/Lists/` and
  `Deeds/` with a `generated` marker and a hash. ADR
  `20261215-generated-copy-marker`.
- `./vault` holds `readNoteFiles` and `writeExport`. The main entry has
  no Node module, and a test checks it.
- `TickOptions.parent` now requires `completed`.
- Live vault, read only: 107 work notes and 1 list, 0 failures. Fields
  and bodies equal. A second import writes 0 cells. 21 repeats take the
  core's id. 5 links with no target stay in `extra`.
- Next: `athena-tasks-server` runs the import once with `adopt` on the
  first export. `task-db-in-the-app` implements the `Db` port.
