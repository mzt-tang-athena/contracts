---
title: Schemas import vault notes into rows and export rows to notes
created: 2026-12-15
priority: high
assignee: omp
pr:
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
- [ ] Round trip of the live work notes: fields and bodies equal
- [ ] Import twice gives the same rows and no new changes
- [ ] Each failing note lists with its error
- [ ] The main entry pulls in no Node module

## Outcome
(filled in before moving to done/)
