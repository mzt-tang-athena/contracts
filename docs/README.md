# Docs

The index of every doc in this repo. The layout is in
[the docs reference](reference/docs.md).

## Guides

- [Release a package](guides/release-a-package.md): the version bump, the
  tag names, and the publish workflow
- [Use the shared toolchain](guides/toolchain.md): Node, the package token,
  prose lint, the gate, template sync, hooks, and the docs check

## Reference

- [Packages](reference/packages.md): what each package holds, its entry
  points, and the repo layout
- [Notes for consumers](reference/consumers.md): Node 26, the token, the
  install, and what each `schemas` version changed
- [Task sync core](reference/task-sync-core.md): the merge rule for task
  rows in SQLite
- [Task import and export](reference/task-import-and-export.md): the vault
  to rows, and rows to notes
- [Vault check](reference/vault-check.md): the `vault-check` command, its
  flags and its rules
- [Agent rules](reference/agent-rules.md): the rules every repo shares
- [Docs convention](reference/docs.md): the README sections and the
  `docs/` layout
- [Shared files](reference/shared-files.md): what each synced file does

## Package readmes

- [schemas vocabulary](../packages/schemas/VOCABULARY.md): what each note
  property and row column means
- [browser-driver](../packages/browser-driver/README.md): the run event
  types
- [vale-rules](../packages/vale-rules/README.md): the rules, install and
  overrides

## Direction

- [Roadmap](roadmap.md): the themes this repo works toward

## Decisions

- [Decision record](adr/): one ADR per decision, named by date
