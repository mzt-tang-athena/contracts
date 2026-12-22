# Notes for agents working in this repo

Read `README.md`, then `docs/README.md`. Then read
`docs/reference/agent-rules.md`. It holds the workspace layout and the
rules for any change that every home repo shares. project-template owns
that file, so edit it only there.

## Rules for this repo

- The repo is public. Keep private host names, paths and tokens out of
  every file.
- A release bumps the package's version before the tag. The steps are in
  `docs/guides/release-a-package.md`.
- This repo lints its docs with the `vale-rules` pack in its checkout.
  Keep `make sync-styles` on `packages/vale-rules/bin/vale-rules.js`.
