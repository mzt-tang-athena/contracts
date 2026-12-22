# contracts lints its docs with the pack in its checkout

- **Status:** accepted
- **Date:** 2026-12-22

## Context

Every home repo lints its prose with the `MyRules` pack from
`@mzt-tang-athena/vale-rules`. project-template installs the package from
GitHub Packages as a dev dependency. Its `make sync-styles` runs
`npx vale-rules sync` after `npm ci`, and its CI docs job writes a package
token first.

contracts is the repo that ships that package. It joins the template sync
in this change, so it takes the template's lint chain. It has to choose
where its own copy of the pack comes from.

## Decision

contracts lints its docs with the pack in its checkout.
`make sync-styles` runs `node packages/vale-rules/bin/vale-rules.js sync`.
CI runs the same target, with no `npm ci` and no package token in the docs
job. The repo lists no `@mzt-tang-athena/vale-rules` dependency.

We rejected two alternatives:

- **The published package as a dev dependency, as in the template.** The
  docs would lint with the last release, not the rules in the PR. A rule
  change could only lint this repo's docs after a tag. The docs job would
  also need `npm ci` and a token, for a package whose source sits in the
  same checkout.
- **`npx vale-rules sync` through the workspace link.** npm links the
  workspace bin, so the command reaches the local copy. It needs `npm ci`
  first, though, and it reads as the registry copy. The direct path says
  which copy runs.

## Consequences

A rule change lints this repo's docs in the same PR that makes it. The
docs job stays free of npm and of secrets.

This repo's `sync-styles` and the CI docs job differ from the template's.
A template update that changes either needs a hand merge here. The
`Makefile` is not a synced file, so the sync never overwrites it.
