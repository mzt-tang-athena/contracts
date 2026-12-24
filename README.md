# contracts

Central schemas for the monkey projects and athena services, and the shared
Vale style pack. One package per domain lives under `packages/`. Projects
contribute their schemas here and consume the shared ones as versioned
packages from GitHub Packages.

## Status

Active. Three packages publish from here: `schemas` 0.12.0,
`browser-driver` 0.2.0 and `vale-rules` 0.2.0. They need Node 26 or later.

## Quick start

To use a package, point the `@mzt-tang-athena` scope at GitHub Packages
with a `read:packages` token, then install it:

```sh
npm install @mzt-tang-athena/schemas@^0.12.0
```

The token and scope setup is in
[the consumer notes](docs/reference/consumers.md).

To work on the repo, clone it and set it up once:

```sh
npm ci
make hooks
npm run build
```

In a new worktree, run `scripts/worktree-setup.sh`, then `npm run build`.
The script writes `.worktree.env`, points Git at `hooks/`, and runs
`npm ci`.

## Develop

Run `scripts/gate.sh` before you open or update a PR. It writes a receipt
keyed by the head commit, and posts a `local-gate` commit status.

```sh
scripts/gate.sh full   # make ci: the checks, the tests and the prose lint
scripts/gate.sh fast   # make lint: the checks and the prose lint
```

With no mode, the gate picks one from the changed paths. Prose alone runs
`fast`, and anything else runs `full`.

`make ci` runs the same steps as CI. It runs the secrets, record and docs
checks, then `npm ci`, `npm test`, `npm run typecheck`, `npm run build`
and `npm run check:package`. It ends with the Vale rules test and
`make lint-docs`.

No test skips on the host. Every check on a real vault has a twin on a
fixture vault, and CI runs the twin. To run the checks on the real vault,
run `npm run test:live`. It reads `$HOME/vault/main`, or the folder in
`LIVE_VAULT`, and fails with a message when that folder is missing.
`npm run bench` times `vault-check` on a generated vault of 2000 notes.

This repo lints its docs with the `vale-rules` pack in the checkout.
Vale, the package token and the template sync are in
[the toolchain guide](docs/guides/toolchain.md). A release is a tag, as
[the release guide](docs/guides/release-a-package.md) says.

## Docs

Start at [the docs index](docs/README.md). It links the guides, the
reference pages for each package, the package readmes, the roadmap, and
the decision record.
