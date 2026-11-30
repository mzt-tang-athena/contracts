---
title: Work notes name their kind, and Dock is their folder
created: 2026-11-30
priority: normal
assignee:
pr:
depends: []
---

## Spec

Phase 1 of ADR `20261130-work-notes-name-their-kind`.

- Replace `taskFrontmatter` with one union of four schemas on a
  shared base, selected by `kind`: tasks, deeds, quests and series.
  Keep the bare and link forms of `kind`.
- A deed parses as `[[deeds]]` and needs a `status`. A `status` on
  another kind is an error.
- A quest needs `due`. A series has no `due`, needs `makes`
  (`[[tasks]]` or `[[quests]]`), and may carry `recurrence`.
- Any work note may carry `series`, a link to its series note.
- `VOCABULARY.md`: the folder map names `Dock/` for tasks, deeds,
  quests, series and lists. `Tasks/`, `Deeds/` and `Tasks/Lists/`
  retire. Rewrite the Task and Deed sections, and add Quest and
  Series sections.
- `vault-check` reads `Dock/`, and reads the old folders until the
  move lands.
- Ship a major version. Repeats keep `recurrence previous` until
  ticket `20261130-repeats-move-to-series`.

## Acceptance

- [ ] Each kind passes with its own fields and fails without them.
- [ ] A deed without a status, and a task with one, fail.
- [ ] A quest without `due`, and a series with `due`, fail.
- [ ] A sweep of the live vault lists only the 11 status-less deeds.
- [ ] `VOCABULARY.md` and the CLI help name the four kinds and
      `Dock/`.

## Outcome
