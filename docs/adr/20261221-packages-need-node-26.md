# The packages need Node 26

- **Status:** accepted
- **Date:** 2026-12-21

## Context

CI and the publish workflow ran Node 22. Each package declared
`engines.node` as `>=22`. Node 26 became the active LTS in October
2026. Node 24 is in maintenance until April 2028. Node 22 reaches end
of life in April 2027.

CI runs one Node line per job, and we add no jobs, because Actions
minutes are scarce. That means CI proves one runtime. Every consumer
of these packages is ours. monkey-tasks, monkey-budget, my-home and
project-template pin `vale-rules@^0.1.0` and run Node 22 in CI today.

`engines` is a promise to consumers. npm warns with `EBADENGINE` when
the running Node is below the floor, and refuses under `engine-strict`.

## Decision

We move CI to Node 26, and every package's floor to `>=26`. The floor
is the Node line CI runs, so the package promises only what CI proves.
`@types/node` follows the floor, so the typecheck rejects an API the
floor lacks.

We rejected keeping `>=22`. CI would no longer test it, and it reaches
end of life in four months. We rejected `>=24` for the same reason.
CI would test only 26, and a second Node line costs a matrix of jobs.

A higher floor breaks a consumer on an older Node. Each package takes a
minor version: `schemas` 0.12.0, `browser-driver` 0.2.0 and
`vale-rules` 0.2.0.

## Consequences

- One Node line to reason about, in CI, in `engines` and in the types.
- Earlier versions keep `>=22`. On a 0.x version a caret range stops
  at the next minor. `^0.1.0` never pulls in 0.2.0, so a consumer on
  Node 22 keeps working until it raises its range.
- Each consumer moves to Node 26 before it takes a new version. Each
  consumer repo needs its own ticket for that.
- The floor moves again when CI moves to the next LTS.
