# Notes for consumers

From `schemas` 0.12.0, `browser-driver` 0.2.0 and `vale-rules` 0.2.0, the
packages need Node 26 or later. The ADR
[20261221-packages-need-node-26](../adr/20261221-packages-need-node-26.md)
says why.

## Install a package

Point the scope at GitHub Packages. GitHub Packages needs a token even for a
public package, so add a personal access token with the `read:packages`
scope. [The toolchain guide](../guides/toolchain.md#set-up-the-package-token)
shows how to store the token safely.

```sh
# ~/.npmrc
@mzt-tang-athena:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=YOUR_TOKEN
```

Then install the package:

```sh
npm install @mzt-tang-athena/schemas@^0.13.1
```

A consumer that falls behind shows up in `npm outdated`.

## schemas versions

| Version | Change |
| --- | --- |
| `v0.1.0` | `@monkey-tasks/schemas`, read from a submodule |
| `v0.2.0` | `@mzt-tang-athena/schemas`, read from the registry |
| `v0.2.1` | Declares the package surface: an `exports` map and `engines` |
| `v0.3.0` | Reads a deed note as a task with a status, and drops the deed schema |
| `v0.3.1` | Adds the agent note schema and the journal file name rule |
| `v0.4.0` | Adds the `vault-check` command and its package bin |
| `v0.5.0` | Adds the `Agents/` folder rule to that command |
| `v0.6.0` | Adds the three kinds the operator writes: notes, references and waypoints |
| `v0.7.0` | Names a work note by its kind. Tasks, deeds, quests and series share one union, and `Dock/` holds them all. |
| `v0.8.0` | Adds the row and change schemas for tasks and lists in SQLite. Adds the stamp format and the note to row mapping. |
| `v0.9.0` | Adds the sync core over a small `Db` port. Adds the clock, the guard, the offset, the wire batch and the SQL tables. The `node:sqlite` driver lives at `@mzt-tang-athena/schemas/sqlite`. |
| `v0.10.0` | Adds the import of notes into rows, and the export of rows to read-only notes. Their Node side lives at `@mzt-tang-athena/schemas/vault`. |
| `v0.11.0` | Gives quests and series rows, with a `makes` column. `ImportPlan` drops `skipped`, because every work kind now imports. |
| `v0.12.0` | Needs Node 26, and rejects a date that is not on the calendar, such as `2026-02-30`, in every date field |
| `v0.13.0` | One bad change no longer blocks a sync. `recordPush` and `applyPull` judge each change, and keep the ones they refuse with a reason. `applyPull` returns `{ applied, rejected }`. The push reply gains `rejected`. |
| `v0.13.1` | A dropped push takes back the server's value, even one this device wrote. Migration v4 adds the `acked` table, and the first pull after it is a full pull. |

A row stored before `v0.12.0` with such a date now fails to read. Check
stored dates before a consumer upgrades.

The registry has no release from `0.3.0` to `0.6.0`, because those tags were
never pushed. After `0.2.1`, the next release there is `0.7.0`.
