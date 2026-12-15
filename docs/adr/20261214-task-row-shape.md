# Task and list rows, and the stamp that orders changes

- **Status:** accepted
- **Date:** 2026-12-14

## Context

monkey-tasks ADR `20261214-tasks-live-in-sqlite` moves tasks, lists
and deeds out of markdown notes and into SQLite. The phone and athena
each hold a copy. They sync by sending small changes.

Two programs in two languages must agree on what a row is. They must
also agree on how to tell which change is later. The spike in
monkey-tasks wrote this shape inside throwaway code. We now fix it in
the contract, before either program builds on it.

The spike imported the live vault. It read 107 work notes, 46 tasks
and 61 deeds, plus 1 list. Every note mapped, and the export gave back
every field and body. Five notes link to a task that no longer exists.

## Decision

A row has one column per vault property. A change sets one column of
one row. `packages/schemas` holds the Zod models, the note to row
mapping, and its inverse. `VOCABULARY.md` maps each column to its
property.

- **One table for work.** A deed is a task row with a status, as ADR
  `20261124-deeds-are-tasks-with-a-status` says. Quests and series
  have no row yet. They join when their own ticket lands.
- **Row ids.** An id is 20 lowercase hex digits and means nothing.
  A note's file name changes, so the id cannot come from it.
- **Links hold row ids.** A rename then breaks no link.
- **A link with no target.** The name stays in `extra`, under
  `_unresolved <property>`. The export puts the link back.
- **Unknown properties.** They live in one `extra` column, as the
  parser read them. No property drops out.
- **The `name` column.** It holds the file name. The markdown copy
  for Obsidian reuses it, so links and Bases keep working.
- **Tombstone.** A `deleted` column of true or false. A later
  change to false restores the row.
- **Column values.** Each is JSON in one fixed form. A change with a
  value in the wrong form is invalid. Dates stay as text, as in the
  notes, and the phone's local time is the meaning.
- **Stamp.** 13 digits of milliseconds, 4 lowercase hex digits of
  counter, then the node id, joined by hyphens. Every part has a fixed
  width, so stamps sort as plain text.
- **Stamp rule.** A cell takes a change only when its stamp is larger
  than the cell's own. Equal stamps are one change. Applying a change
  twice changes nothing.
- **Node.** The change repeats the node id that sits inside its
  stamp. The two must match.
- **Tests.** The repo is public, so it holds no real note. A made-up
  set of notes covers every shape. A second test reads the live vault
  when it exists. It checks that every note maps with no loss.

### Options we rejected

- **One JSON document per task.** It stores easily. Two devices
  that edit different fields would then fight over the whole row.
- **An id from the file name.** The spike did this. A rename or a
  second import would give the same task a new id.
- **UUIDs for ids.** They hold nothing a hex id lacks, and they are
  longer to carry in every link.
- **A plain millisecond clock.** Two changes in one millisecond tie.
  A clock that steps back reorders a device's own edits. The counter
  and the rule that a clock never goes back fix both.
- **Names in link columns.** A rename of one task would then need an
  edit to every row that points at it.

## Consequences

- The app and athena parse and check the same shape. A bad change
  fails at the edge.
- The sync core needs the stamp rule and a clock. The clock never
  goes back. It moves past any stamp it sees.
- A column name in a change is a contract. Renaming one is a new ADR.
- A link column may point at a row that is not in the table yet. A
  pull can bring a link before its target. Readers must allow that.
- Some things the contract leaves out: the clock, the wire batch for
  push and pull, and the SQL table definitions. Each is a later ticket.
- The mapping drops an old `lists` property after it folds the first
  link into `list_id`. This matches the task note schema.
- A note of a kind with no row, such as a quest, fails the mapping.
  The import skips it and says so.

## Amendment, 2026-12-15: import ids

An imported row takes its id from the note's path, with one exception
for a repeat's next note. This is the one place a file name feeds an id.
ADR `20261215-import-row-ids` holds the rule and the reasons.

## Amendment, 2026-12-15: quests and series

The app's screens read quests and series, so both get rows. This closes
the gap the first decision left.

- **One table.** A quest and a series are task rows, as a deed is.
  A task's `series` link then resolves to the series row.
- **A `makes` column.** A series row holds the kind it spawns, `tasks`
  or `quests`. No other kind has one, and a series always does.
- **A quest needs a `due`. A series has none.** The row union checks
  both, as it checks a deed's status.
- **A series keeps little.** Its columns hold `title`, `created`,
  `recurrence`, `makes` and `completed`. The app ticks a series, so
  `completed` has one owner, the column. Any other property stays
  in `extra`, so the note comes back whole. That covers `list`,
  `reminders` and `alert weight`: the editor hides them for a series,
  so no column holds them yet.
- **The column wins.** On export, `extra` never overrides a column the
  kind owns, so a stale value in `extra` cannot show a ticked series.
- **Migration 2.** A database made before this adds the column.
- **Export.** A quest and a series write under `Tasks/`.

We rejected a second table for series. A task links to its series by
row id, and one table keeps that link a plain lookup.

`ImportPlan` loses `skipped`, since no work kind lacks a row now.
athena-infra reads `report.skipped` and must drop that read when it
pins this version.
