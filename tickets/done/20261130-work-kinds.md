---
title: Work notes name their kind, and Dock is their folder
created: 2026-11-30
priority: normal
assignee: omp
pr: 31
depends: []
---

## Spec

Phase 1 of ADR `20261130-work-notes-name-their-kind`.

Start after monkey-tasks ticket `20261124-deed-vault-tidy` has moved
the 11 status-less deeds to `Notes/`. Until then they fail the new
deed schema.

- Replace `taskFrontmatter` with one union of four schemas on a
  shared base, selected by `kind`: tasks, deeds, quests and series.
  Keep the bare and link forms of `kind`.
- Every kind needs `created`, deeds included. The deed tidy
  backfills the 15 deeds that lack it.
- A deed parses as `[[deeds]]` and needs a `status`. A `status` on
  another kind is an error.
- A quest needs `due`. A series has no `due`, needs `makes`
  (`[[tasks]]` or `[[quests]]`), and may carry `recurrence`.
- A dated task or quest may carry `series`, a link to its series
  note.
- `VOCABULARY.md`: the folder map names `Dock/` for tasks, deeds,
  quests, series and lists. `Tasks/`, `Deeds/` and `Tasks/Lists/`
  retire. Rewrite the top rules block, where only `kind` is required
  on a deed, the Task and Deed sections, and add Quest and Series
  sections.
- `vault-check` already walks the whole vault and picks a schema by
  `kind`. Point it at the union. It needs no folder rule.
- `test/vault-sweep.test.ts` checks the union, and walks `Dock/`
  as well as `Tasks/` and `Deeds/` while the move is pending.
- Ship `0.7.0`. Repeats keep `recurrence previous` until ticket
  `20261130-repeats-move-to-series`.

## Acceptance

- [x] Each kind passes with its own fields and `created`, and fails
      without them.
- [x] A deed without a status, and a task with one, fail.
- [x] A quest without `due`, and a series with `due`, fail.
- [x] The live vault sweep passes with no failures.
- [x] `VOCABULARY.md` and the CLI help name the four kinds and
      `Dock/`.

## Outcome

`workFrontmatter` picks one schema by `kind`: tasks, deeds, quests and
series, each built on one shared base. A deed needs `status` and
`created`, a quest `due`, a series `makes` and no `due`. A status on
another kind is an error. `VOCABULARY.md` names `Dock/` and the four
kinds, and so does the CLI help. The live vault sweep passes at
`ae9caae` with no failures. `0.7.0` ships the change.
