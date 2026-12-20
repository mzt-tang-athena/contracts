---
title: The local gate runs the tests, not just the lint
created: 2026-12-04
priority: normal
assignee: work-laptop
pr: 39
depends: []
---

## Spec

This repo has no `scripts/gate.sh` and no `ci` target. The template's
gate falls back to `make lint`. It checks records and prose in about
one second. A full receipt says nothing about the schemas. On 2026-12-04, PR #31 merged on such a receipt; its lane ran
the CI steps by hand instead.

- Take `scripts/gate.sh` from project-template, as monkey-tasks did.
- Add a `ci` target that runs what `ci.yml` runs. It runs `lint`
  first, so the record check and prose lint stay. Then it runs the
  vale-rules test, `npm test`, `npm run typecheck`, `npm run build`
  and `npm run check:package`.
- Keep `lint` as the fast gate.
- README names `scripts/gate.sh` as the step before a PR.

## Acceptance

- [x] `scripts/gate.sh full` runs `npm test` and fails when it fails.
- [x] `scripts/gate.sh fast` still runs only the lint.
- [x] A full receipt names `npm test` among its steps (as `make ci`;
  see Outcome).
- [x] A full gate fails on a prose error, as `make lint` does.

## Outcome

`scripts/gate.sh` and `scripts/changed-paths.sh` are the template's
bytes. A new `ci` target runs `lint`, then the Vale rules test,
`npm test`, `npm run typecheck`, `npm run build` and
`npm run check:package`. `lint` stays the fast gate. README names the
gate as the step before a PR.

A full gate passed on the clean head. A failing test made it fail at
`npm test`, before the typecheck. A `There is` sentence in README made
it fail at the prose lint. `fast` ran only `make lint`.

The third line does not hold as written. The gate records make
targets, so a full receipt's one step is `make ci`. That target runs
`npm test`, and a failed test fails the receipt. Naming `npm test` in
the receipt would mean changing the template's `gate.sh`. The
operator accepted `make ci` as enough.

On macOS the gate needs GNU `date` for `date +%s%3N`, and
`scripts/check-records.sh` needs bash 4. Both hold on athena.
