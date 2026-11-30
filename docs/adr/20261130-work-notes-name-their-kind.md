# Work notes name their kind and share one Dock folder

- **Status:** accepted
- **Date:** 2026-11-30

## Context

The vault has one kind of note for work, the task. ADR
`20261124-deeds-are-tasks-with-a-status` made a deed a task with a
status. The reader turns `kind: "[[deeds]]"` into the task kind, so
the app tells a deed from a task only by the status.

The planner now needs two more roles. A quest is an event the
operator could join, such as figure drawing. An evergreen is a practice
they always want to do, such as reading. Skipping either one breaks
nothing. Discovery ticket 0092 in monkey-tasks proposed a third
marker, an `optional` flag on the task.

Each new role added this way is one more field the code must check.
About 13 app files read a note's `status`. About 7 of them use it to
decide whether a note is a deed. An `optional` flag would add a second check, and
the two would have to agree. The checker already warns when
two fields disagree.

Work notes sit in three folders: `Tasks/`, `Deeds/` and
`Tasks/Lists/`. Every one of the 15 task notes and 72 deed notes
already carries a `kind`. The operator wants no folder that the
`kind` already makes redundant.

The operator settled this with an agent on 2026-11-29 and 2026-11-30,
in the 0092 design session.

## Decision

Every work note names its role in `kind`. Each kind has its own
schema, built on one shared base. The schemas form one union that
the `kind` value selects.

| Kind | `due` | `status` | Holds |
|---|---|---|---|
| `[[tasks]]` | optional | never | owed work |
| `[[deeds]]` | optional | required | a project with a status |
| `[[quests]]` | required | never | an event you could join |
| `[[series]]` | never | never | what repeats or spawns |

Every kind needs `created`, as a task does today. Deeds need it too:
the deed tidy backfills it on the 15 deeds that lack it.

- **Series.** A series note holds what its dated notes share.
  `makes` names the kind it spawns, `[[tasks]]` or
  `[[quests]]`. An optional `recurrence` holds its rule.
- **Evergreen.** An evergreen is a series with no rule. Each time
  the operator plans it on a day, the app writes a dated task.
- **The link back.** A dated task or quest links to its series with
  `series: "[[<series name>]]"`. Obsidian lists every dated note in
  the series note's backlinks. That list is the history.
- **Status.** Only a deed carries `status`. A status on any other
  kind is an error.
- **One folder.** Tasks, deeds, quests, series and list notes all
  live in `Dock/`. The `kind` decides what a note is, never the
  folder. `Tasks/`, `Deeds/` and `Tasks/Lists/` retire.

We build it in two phases.

1. The four kinds, evergreens as series, and `Dock/`.
2. Repeating tasks and quests move onto series notes. The
   `recurrence previous` chain from monkey-tasks ADR 0027 retires.
   Phase 2 lands as a dated amendment here.

### Options we rejected

- **An `optional` flag on the task.** This was the discovery's
  shape A, and later `optional: "[[quest]]"`. Each is one more field
  that must agree with `status`.
- **Tags such as `quest`.** Nothing checks a tag, and tags already
  mean topics.
- **A SQLite index built from the notes.** It speeds up queries
  and joins. It does not stop the code from guessing a note's role.
  We revisit it if we measure a speed problem.
- **A database as the source of truth.** It brings real
  constraints and migrations. Obsidian would no longer be the place
  to edit a note, and two-way sync is hard.
- **A config note for every task.** It doubles the files and
  shares nothing. A series note pays off because many dated notes
  share it.
- **A folder per kind.** The `kind` already says it, and the
  operator wants fewer folders.
- **No list notes.** A list would exist only through a task's
  `list` value. An empty list would vanish, and `[[Focus]]` would
  point at a note that does not exist.
- **Other folder names.** `Tasks` does not fit a deed or a quest.
  `Doings` reads as a verb. `Core` says nothing about its contents.
  `Agenda` sounds like meetings.

## Consequences

The app reads each note's kind instead of guessing from its fields.
In monkey-tasks, one table of rules per kind replaces the scattered
status checks. A new kind costs one schema and one row in that table.

The schema change breaks its consumers. The package is at `0.6.0`, so
it ships as `0.7.0`.
Each consumer, the app and `vault-check`, moves in the same wave.

The move to `Dock/` touches every work note once. It moves files and
changes no property, because every note already has its kind. The
operator approves the list of moves first, as the deed tidy's rule
asks.

A deed now needs a status. The 11 deed notes with no status are
reference notes, and they would fail. The monkey-tasks ticket
`20261124-deed-vault-tidy` moves them to `Notes/`, and it lands
before phase 1.

Links use the note name, not its folder, so they keep working after
the move. A name now has to be unique across all work notes. No name
appears in both `Tasks/` and `Deeds/` today.

`VOCABULARY.md` changes its folder map in phase 1. The Deeds section
stops saying that a deed reads as a task.
