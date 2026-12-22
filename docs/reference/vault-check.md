# Vault check

`@mzt-tang-athena/schemas` ships `vault-check`, the one rule engine for the
vault. The ADR
[20261126-vault-writing-standards](../adr/20261126-vault-writing-standards.md)
says why.

It reads a note's `kind` and checks it against that kind's schema. A task,
deed, quest or series in `Dock/` each has one, and so does a list note. It
also checks a journal file name. It resolves the `types` links on an agent
note against the vault's file names. It keeps `Agents/` flat, and holding
agent notes only. A malformed notes, references or waypoints note is a
warning, and an error under `--agent`.

## Run it

From a checkout, build first:

```sh
npm ci && npm run build

# one note, or a whole vault root
node packages/schemas/dist/vault-check-bin.js ~/vault/main/Agents/x.md
node packages/schemas/dist/vault-check-bin.js ~/vault/main

# text an agent has not written yet, as a hook sees it
node packages/schemas/dist/vault-check-bin.js --stdin \
  --path Agents/x.md --vault ~/vault/main --agent < proposed.md
```

From the registry, the package bin puts it in `node_modules/.bin`:

```sh
npm install @mzt-tang-athena/schemas@^0.12.0
node_modules/.bin/vault-check --vault ~/vault/main
```

## Flags

| Flag | Meaning |
|---|---|
| `--vault <root>` | the vault root; discovered when absent |
| `--agent` | an agent never creates a `kind: "[[notes]]"` note; editing one warns |
| `--warn` | print problems and exit 0 (default) |
| `--block` | exit 1 on an error; warnings never fail |
| `--json` | print the problems as JSON |

## Rules

Without `--vault`, the checker walks up from the note's folder to the
nearest folder holding `.obsidian` or `.git`. If there is none, it exits 2
and asks for `--vault`. It never reads the cwd. A vault root alone, as
`<path>` or as `--vault <root>`, checks every note under it.

A problem prints as `path: field: message`, and a warning's message starts
with `warning: `.

- The checker reads only the file name of a note under `Journal/Daily/`. A
  bad name is a warning, so a journal write is never blocked.
- A note directly in `Agents/` whose kind is not `agents` is an error.
- A note in an `Agents/` subfolder is a warning, because the folder is
  flat.
- An `Agents` folder deeper in the vault, such as `Archive/Agents/`, is not
  this folder, and the rule ignores it.
- A malformed notes, references or waypoints note is a warning. Under
  `--agent`, the same note is an error, because the hooks never block the
  operator.

The checker skips `AGENTS.md` files and the `.obsidian`, `.git` and `.omp`
folders. It skips the `Templates`, `_Templates` and `90-Templates` folders
at the vault root. An unreadable folder gets one warning,
`path: -: warning: unreadable, skipped`.
