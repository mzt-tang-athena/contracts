# Packages

This repo holds one package per domain under `packages/`. Each publishes to
GitHub Packages under the `@mzt-tang-athena` scope. Projects contribute
their schemas here and consume the shared ones as versioned packages.
[ADR 0001](../adr/0001-one-contracts-repo.md) says why one repo holds them.

| Package | Holds | Current | Tag |
| --- | --- | --- | --- |
| `@mzt-tang-athena/schemas` | The notes vocabulary, task rows, sync core, import and export, and `vault-check` | 0.12.0 | `v0.12.0` |
| `@mzt-tang-athena/browser-driver` | The run event stream for the browser driver service | 0.2.0 | `browser-driver-v0.2.0` |
| `@mzt-tang-athena/vale-rules` | The shared `MyRules` Vale style pack and the LIX rule | 0.2.0 | `vale-rules-v0.2.0` |

Every package needs Node 26 or later. How to install one is in
[the consumer notes](consumers.md). How to release one is in
[the release guide](../guides/release-a-package.md).

## Repo layout

| Path | Holds |
| --- | --- |
| `packages/` | One package per domain: hand-written Zod models, and the shared Vale style pack |
| `docs/adr/` | The decision record |
| `tickets/` | The work queue. The rules live in `tickets/README.md`. |
| `scripts/` | The gate and the checks, synced from project-template |

## schemas

`@mzt-tang-athena/schemas` holds the notes vocabulary. It holds the work
kinds, lists, agent notes, the operator's notes, references, waypoints, and
the journal file name. It moved here from monkey-tasks.

- [`packages/schemas/VOCABULARY.md`](../../packages/schemas/VOCABULARY.md)
  explains each property and maps each row column to its property.
- [Task sync core](task-sync-core.md): the merge rule for task rows in
  SQLite.
- [Task import and export](task-import-and-export.md): the vault to rows,
  and rows to notes.
- [Vault check](vault-check.md): the `vault-check` command.

It has three entry points:

| Entry | Holds |
| --- | --- |
| `@mzt-tang-athena/schemas` | The schemas, the sync core, and import and export. It stays free of Node modules. |
| `@mzt-tang-athena/schemas/sqlite` | `openSqlite`, the `node:sqlite` driver |
| `@mzt-tang-athena/schemas/vault` | The Node side of import and export: `readNoteFiles` and `writeExport` |

The package bin is `vault-check`.

## browser-driver

`@mzt-tang-athena/browser-driver` holds the run event schema for the browser
driver service. The event types and an example are in
[its README](../../packages/browser-driver/README.md).

## vale-rules

`@mzt-tang-athena/vale-rules` holds the `MyRules` pack and the LIX rule.
Each repo adds the dependency and runs `npx vale-rules sync` before Vale.
The command copies the pack into `.vale/styles`. It leaves `write-good` and
repo-local rules alone. The rules, install and override notes live in
[its README](../../packages/vale-rules/README.md).

This repo lints its own docs with the pack in its checkout. A rule change
then lints them in the same PR. `make sync-styles` runs
`packages/vale-rules/bin/vale-rules.js` directly. The ADR
[20261222-contracts-lints-with-its-own-pack](../adr/20261222-contracts-lints-with-its-own-pack.md)
says why. The generated `.vale/styles/MyRules` and `.vale/styles/Readability`
directories are not committed.
