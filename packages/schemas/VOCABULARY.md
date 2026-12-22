# Vault note vocabulary

The single contract for every client that reads or writes vault notes:
the mobile app, Obsidian, vault agents, and a future MCP server on
athena. The Zod models in `src/vocabulary.ts` are the executable form
of this file. This document explains what each property means.

Rules that hold for all note types:

- The file name, without extension, is the note's title.
- Wikilink-valued properties are stored in their quoted form, for
  example `status: "[[active]]"`.
- A `kind` property reads as the bare value (`tasks`) or the link form
  (`"[[tasks]]"`). It always parses to the link form, and writers store
  the link form.
- Dates are `YYYY-MM-DD`. Datetimes are `YYYY-MM-DDTHH:MM`, seconds
  optional. No time zones; the phone's local time is the meaning. The
  day must be on the calendar, so `2026-02-30` fails.
- An absent property means the documented default. A notes,
  references or waypoints note needs only `kind`. A work note needs
  `created` too. A deed also needs `status`, a quest `due`, and a
  series `makes`.
- Properties the schemas do not know are preserved, never rejected, so
  notes keep whatever Obsidian plugins add.
- Anything the app or a query needs lives in the note. Filesystem
  metadata is a cache, never a source of truth.

## Vault folders

| Folder | Holds |
|---|---|
| `Dock/` | work notes: tasks, deeds, quests, series and lists |
| `Notes/` | the operator's own thinking |
| `References/` | things the operator looks up |
| `Waypoints/` | the areas of the operator's life |
| `Journal/Daily/` | one note per day, `YYYY-MM-DD.md` |
| `Journal/` | other subfolders: weekly, quarterly, yearly reviews, dreams, memories |
| `Agents/` | what an agent writes for the operator; flat |
| `Inbox/` | raw capture, not yet sorted |
| `Archive/` | retired notes |
| `Templates/` | Templater sources and Bases |
| `Attachments/` | images and drawings |
| `TaskForge/` | TaskForge app settings; the app owns them |

A work note's `kind` decides what it is, never its folder. `Tasks/`,
`Deeds/` and `Tasks/Lists/` retire, and their notes move to `Dock/`.

The root notes (`deeds.md`, `notes.md` and the rest) are hubs that embed
a Base.

- Leave `Archive/` as it is. Do not edit, rename or move a note there.
- Search for a note by name before you create one. Two files with one
  name make `[[name]]` links ambiguous.
- Link by name, `[[name]]`, not by folder path.

## Work notes

Every work note names its role in `kind`. Each kind has its own schema,
built on one shared base, and `workFrontmatter` picks one by `kind`.

| Kind | `due` | `status` | Holds |
|---|---|---|---|
| `"[[tasks]]"` | optional | never | owed work |
| `"[[deeds]]"` | optional | required | a project with a status |
| `"[[quests]]"` | required | never | an event you could join |
| `"[[series]]"` | never | never | what repeats or spawns |

Every work note needs `created`. A status on any kind but a deed is an
error. A dated task or quest may link to its series with
`series: "[[<series name>]]"`. See ADR
`20261130-work-notes-name-their-kind`.

## Task notes

One file per task in `Dock/`. The filename is what the task is. The
body is optional free text, usually empty. A task parses as
`"[[tasks]]"` and never carries a `status`.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[tasks]]"` | required | the note type marker |
| `created` | date or datetime | required | the day the task was created |
| `completed` | date or datetime | open | present means done; the date is when |
| `due` | date or datetime | unscheduled | the day the task matters |
| `reminders` | datetimes | silent | when the phone buzzes; several allowed |
| `recurrence` | RRULE string | one-off | iCalendar recurrence for `due` |
| `recurrence previous` | wikilink | none | the earlier repeat this one follows |
| `series` | wikilink | none | the series note this dated task belongs to |
| `alert weight` | `harsh` or `quiet` | quiet | `harsh` opts in to an alarm; `quiet` is a normal reminder |
| `list` | wikilink | Main | the one list this task belongs to |
| `blocked by` | wikilinks | unblocked | each linked note must finish before this one starts |

An old `lists` property reads its first link. It is validated, then
dropped; writers store `list`.

`alert weight` decides delivery only. A normal reminder writes nothing,
because absent means `quiet`. A task that needs a real alarm writes
`harsh`. An empty property means the same as an absent one, and any
other value also reads `quiet`, so a typo never makes an alert silent.
The schema reports a warning for that other value, and not for an empty
one. A warning is not an error: the note stays valid, its row stays,
and the app can name the value to fix. An error still hides the row.

An old `after` property holds order links. The reader checks it and
keeps it in the output. It never reads it as `blocked by`. Most `after`
links mean order. A vault tidy splits it later.

Derived state: done means `completed` is present, for every work note.
A note whose `status` and `completed` disagree still reads. The schema
warns about it. The app writes the two together.

Deferred until a consumer exists: `cancelled`, `updatedAt`, manual
ordering inside a list, subtasks. See ticket 0004.

## Deed notes

A deed is a project with a status. It parses as `"[[deeds]]"`, and it
needs a `status` and a `created` date. A deed without a status is an
error, not a task. Deeds live in `Dock/`.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[deeds]]"` | required | the note type marker |
| `created` | date or datetime | required | the day the deed was created |
| `status` | `"[[backlog]]"`, `"[[active]]"`, `"[[done]]"`, `"[[dropped]]"`, `"[[someday]]"` | required | the stage the project is at |
| `completed` | date or datetime | open | present means done; the date is when |
| `due` | date or datetime | unscheduled | the day the deed matters |
| `blocked by` | wikilinks | unblocked | each linked note must finish before this one starts |

A deed carries the other task fields too: `reminders`, `recurrence`,
`alert weight` and `list`. A status holds its quoted wikilink form, and
a bare value (`backlog`) is wrapped on read. Free-form properties on
individual deeds (`repo`, `pursuit`, `estimate`, `tags`, `parent deed`,
`categories`, `types`) are kept as they are.

## Quest notes

A quest is an event the operator could join, such as figure drawing.
It parses as `"[[quests]]"` and needs a `due` date and a `created`
date. It never carries a `status`. Skipping a quest breaks nothing.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[quests]]"` | required | the note type marker |
| `created` | date or datetime | required | the day the quest was written |
| `due` | date or datetime | required | the day and time the event happens |
| `series` | wikilink | none | the series note that made this quest |
| `completed` | date or datetime | open | present means the operator went |
| `blocked by` | wikilinks | unblocked | each linked note must finish first |

A quest carries the other task fields too: `reminders`, `alert weight`
and `list`. A `due` with a time is the usual form, because the operator
plans the day around it.

## Series notes

A series holds what its dated notes share. It parses as `"[[series]]"`
and needs `created` and `makes`. It has no `due` and no `status`.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[series]]"` | required | the note type marker |
| `created` | date or datetime | required | the day the series was written |
| `makes` | `"[[tasks]]"` or `"[[quests]]"` | required | the kind of note the series spawns |
| `recurrence` | RRULE string | evergreen | the rule the series repeats on |

An evergreen is a series with no `recurrence`. Each time the operator
plans it on a day, the app writes a dated task. A dated note links back
with `series: "[[<series name>]]"`, and the series note's backlinks are
the history.

## List notes

One file per list in `Dock/`. A list is a curated bucket of work notes;
a note belongs to a list through its `list` property. A note with the
old `lists` property reads its first link.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[lists]]"` | required | the note type marker |
| `created` | date | required | the day the list was created |

A list needs no other metadata yet. List notes earn properties of their
own (pinned order, icon, a waypoint) only when a feature asks for them.

## Rows and changes

Tasks, deeds, quests, series and lists also live as rows in SQLite,
per ADR `20261214-task-row-shape`. The Zod models are in `src/rows.ts`.
The mapping from a note to a row, and back, is in `src/row-mapping.ts`.
A row holds one column per property below.

A row id is 20 lowercase hex digits and means nothing. A link column
holds the row id of its target, never a name.

### Task rows

One table, `tasks`, holds every work kind. A deed is a row with
`kind` `deeds` and a `status`. A quest and a series are rows too.

| Column | Property | Form | Absent means |
|---|---|---|---|
| `id` | none | row id | never absent |
| `kind` | `kind` | `tasks`, `deeds`, `quests` or `series`, bare | never absent |
| `name` | the file name | text, no `.md` | never absent |
| `title` | `title` | text | `null` |
| `created` | `created` | date or datetime | never absent |
| `due` | `due` | date or datetime | `null` |
| `completed` | `completed` | date or datetime | `null`, open |
| `recurrence` | `recurrence` | RRULE text | `null`, one-off |
| `previous_id` | `recurrence previous` | row id | `null` |
| `reminders` | `reminders` | list of datetimes | `[]` |
| `list_id` | `list`, or the first `lists` | row id | `null`, Main |
| `sort_order` | `order` | integer | `null` |
| `alert_weight` | `alert weight` | `harsh` or `quiet` | `null`, reads quiet |
| `status` | `status` | `backlog`, `active`, `done`, `dropped`, `someday`, bare | `null` on a task |
| `series_id` | `series` | row id | `null` |
| `makes` | `makes` | `tasks` or `quests`, bare | `null`, only a series has it |
| `blocked_by_ids` | `blocked by` | list of row ids | `[]` |
| `after_ids` | `after` | list of row ids | `[]` |
| `body` | the text below the frontmatter | text, bytes as written | `""` |
| `extra` | every other property | object of text, text list or `null` | `{}` |
| `deleted` | none | `true` or `false` | `false` |

- A row with `kind` `deeds` needs a `status`. No other kind has one.
- A `quests` row needs a `due`. A `series` row needs `makes` and has
  no `due`.
- A series row fills only `title`, `created`, `recurrence`, `makes`
  and `completed`. Its other properties stay in `extra`, as the parser read
  them, so the note comes back whole.
- `status` holds the bare word. The note holds `"[[active]]"`.
- `kind` holds the bare word. The note holds `"[[tasks]]"`.
- A write sets `alert_weight` only for a note that names one. An
  unreadable value reads `quiet`.
- `extra` keeps `tags`, `categories`, `parent deed`, `repo` and any
  property a plugin adds, as the parser read them.
- A link whose target is not a row stays in `extra`, under the key
  `_unresolved ` plus the property: `_unresolved recurrence previous`.
  The value is the target's name, or a list of names for `blocked by`
  and `after`. The export puts the link back.
- An old `lists` property folds into `list_id` and drops, as in a task
  note.
- `deleted` is the tombstone. A later change to `false` restores.

### List rows

One table, `lists`.

| Column | Property | Form | Absent means |
|---|---|---|---|
| `id` | none | row id | never absent |
| `name` | the file name | text, no `.md` | never absent |
| `created` | `created` | date | never absent |
| `body` | the text below the frontmatter | text | `""` |
| `extra` | every other property | as in task rows | `{}` |
| `deleted` | none | `true` or `false` | `false` |

### Changes

A change sets one column of one row.

| Field | Form |
|---|---|
| `stamp` | `1765700000000-000a-phone` |
| `table` | `tasks` or `lists` |
| `row` | row id |
| `column` | a column above, never `id` |
| `value` | JSON in the column's form; `null` clears a nullable column |
| `node` | the node id inside the stamp |

A stamp is 13 digits of milliseconds, 4 lowercase hex digits of
counter, and the node id, joined by hyphens. A node id is lowercase
letters, digits and hyphens, 32 at most. Stamps sort as text. A cell
takes a change only when the stamp is larger than the cell's own.

### Import and the markdown copy

`planImport` reads note files by `kind`, in any folder, and never
writes one. It maps tasks, deeds, quests, series and lists.

- A note that fails lands in `failed`, with its reasons.
- `readNoteFiles` in `./vault` leaves out `Templates/`, `90-Templates/`,
  `Archive/` and hidden folders.

- A row id is 20 hex digits of the SHA-1 of the note's path in the
  vault, such as `Tasks/Buy milk.md`.
- A repeat's next note has a `recurrence previous` link and a `due`.
  Its id is `nextRepeatId(predecessor id, due)`.
- A cycle keeps its path id. A sibling with the same due does too.
- A second note with a name that another holds fails. A link cannot tell
  them apart.
- A rerun adds the notes that have no row and keeps every row it has.

`exportNotes` writes each live row as a note, and `writeExport` in
`./vault` puts them in a folder.

| Row | File |
|---|---|
| a task | `Tasks/<name>.md` |
| a deed | `Deeds/<name>.md` |
| a quest | `Tasks/<name>.md` |
| a series | `Tasks/<name>.md` |
| a list | `Tasks/Lists/<name>.md` |

- The file name is the row's `name`, so every wikilink resolves.
- A deleted row has no file.
- `generated` marks a copy. Its value starts with `read only copy of the
  tasks database`, then a comma and a hash of the rest of the note.
- Import ignores `generated`, so a copy imports back to the same fields.
- A hash that no longer fits means someone edited the copy by hand.
- `writeExport` deletes only a note that has the marker.

## Agent notes

One file per note in `Agents/`. An agent note holds what an agent
wrote for the operator to read or keep: a handover, research, or a
note about the life system. The folder is flat. Lists come from a
Base, not from subfolders. A note directly in `Agents/` whose kind is
not `agents` is an error. A note in an `Agents/` subfolder is a
warning.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[agents]]"` | required | the note type marker |
| `created` | date or datetime | required | when the agent wrote the note |
| `categories` | wikilinks | required | one or more categories the note belongs to |
| `types` | wikilinks | untyped | what sort of note this is, such as a handover |
| `tags` | strings | untagged | free tags |

A single category reads as a one-item list. An agent note has no
`status`.

`kind: "[[notes]]"` belongs to the operator's own thinking. Agents
never create a note of that kind. An agent writes `kind: "[[agents]]"`
instead.

Each `types` link must point to a note that already exists, so agents
cannot invent new types. The schema checks the link form only. The
vault checker checks that the note exists. See ADR
`20261126-vault-writing-standards`.

## Notes

One file per note in `Notes/`. A note holds the operator's own
thinking. Agents never create one, and an agent edit only warns. These
notes stay light: only `kind` is required, so `created` is optional.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[notes]]"` | required | the note type marker |
| `created` | date or datetime | none | when the note was written |
| `categories` | wikilinks | none | the waypoints the note belongs to |
| `types` | wikilinks | none | what sort of note this is |
| `related` | wikilinks | none | notes this one relates to |

A single link reads as a one-item list. Every other property, such as
`tags` or `updated`, is kept as written.

The checker reports a malformed note as a warning, and as an error
under `--agent`, so an agent write is caught and the operator is never
blocked.

## References

One file per reference in `References/`: a recipe, a book, or another
thing the operator looks up rather than thinks with. Only `kind` is
required.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[references]]"` | required | the note type marker |
| `created` | date or datetime | none | when the note was written |
| `categories` | wikilinks | none | the waypoints the reference belongs to |
| `types` | wikilinks | none | what sort of reference it is, such as a recipe |
| `related` | wikilinks | none | notes this one relates to |

A single link reads as a one-item list. A reference keeps its own
fields, such as `rating`, `serving size`, `ingredients` or `author`, as
written.

## Waypoints

One file per waypoint in `Waypoints/`: the areas of the operator's
life. A waypoint may sit under another one through `categories`, and a
note's `categories` points at a waypoint. Only `kind` is required.

| Property | Form | Default when absent | Meaning |
|---|---|---|---|
| `kind` | `"[[waypoints]]"` | required | the note type marker |
| `created` | date or datetime | none | when the note was written |
| `categories` | wikilinks | none | the waypoints this one sits under |
| `types` | wikilinks | none | what sort of note this is |
| `related` | wikilinks | none | notes this one relates to |
| `cover` | wikilink | none | the image shown for this waypoint |

A single link reads as a one-item list. A `cover` holds one link, in
the quoted form, for example `cover: "[[image.jpg]]"`.

References and waypoints follow the same checker rule as notes: a
malformed one is a warning, and an error under `--agent`. The three
kinds are in ADR `20261126-vault-writing-standards`, with an amendment
dated 2026-11-26.

## Journal notes

One file per day in `Journal/Daily/`. These daily notes are the
monkey-tasks journal. The contract names only the place and the file
name: `YYYY-MM-DD.md`, a real local date. `journalFileName` checks the
name.

No frontmatter is required. The body grammar belongs to monkey-tasks
ADR `20261112-journal-format`. The vault checker never blocks a write
to a journal note.
