---
title: The local gate runs the tests, not just the lint
created: 2026-12-04
priority: normal
assignee:
pr:
depends: []
---

## Spec

This repo has no `scripts/gate.sh` and no `ci` target. The template's
gate falls back to `make lint`, which checks records and prose in
about one second. A full receipt therefore says nothing about the
schemas. On 2026-12-04, PR #31 merged on such a receipt; its lane ran
the CI steps by hand instead.

- Take `scripts/gate.sh` from project-template, as monkey-tasks did.
- Add a `ci` target that runs what `ci.yml` runs: the record check,
  the vale-rules test, `npm test`, `npm run typecheck`,
  `npm run build` and `npm run check:package`.
- Keep `lint` as the fast gate.
- README names `scripts/gate.sh` as the step before a PR.

## Acceptance

- [ ] `scripts/gate.sh full` runs `npm test` and fails when it fails.
- [ ] `scripts/gate.sh fast` still runs only the lint.
- [ ] A full receipt lists each step it ran.

## Outcome

(filled in before moving to done/)
