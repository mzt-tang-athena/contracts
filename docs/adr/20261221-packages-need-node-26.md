# The packages need Node 26

- **Status:** accepted
- **Date:** 2026-12-21

## Context

CI and the publish workflow ran Node 22. Each package declared
`engines.node` as `>=22`. Node 26 became the active LTS in October
2026. Node 24 is in maintenance until April 2028. Node 22 reaches end
of life in April 2027.

The operator's rule for these repos is that an agent never adds a CI
job. Each job runs one Node line, so CI proves one runtime.

Every consumer of these packages is ours, and each runs Node 22 today:

- monkey-tasks, monkey-budget, my-home and project-template pin
  `vale-rules@^0.1.0` from the registry.
- monkey-tasks builds `schemas` from a `contracts` submodule.
- my-home builds `vault-check` from a pinned contracts commit.

`engines` is a promise to consumers. npm warns with `EBADENGINE` when
the running Node is below the floor, and refuses under `engine-strict`.

## Decision

The floor is the Node line CI runs, so CI and every package move to
Node 26 together. We rejected keeping `>=22` because CI would no longer
test it and it dies in April 2027. We rejected `>=24` because CI would
not test it.

## Consequences

- One Node line to reason about, in CI, in `engines` and in the types.
- `@types/node` follows the floor, so the typecheck rejects an API the
  floor lacks.
- A higher floor breaks a consumer on an older Node. Each package takes
  a minor version: `schemas` 0.12.0, `browser-driver` 0.2.0 and
  `vale-rules` 0.2.0.
- Registry consumers are safe until they raise their range. On a 0.x
  version a caret range stops at the next minor, so `^0.1.0` never
  pulls in 0.2.0.
- Source consumers get the floor as soon as their pin moves past this
  change. That covers the monkey-tasks submodule and the my-home
  `vault-check` pin. npm then warns on Node 22, and no consumer sets
  `engine-strict` today.
- Each consumer moves to Node 26 before it takes a new version or a
  newer pin. Each consumer repo needs its own ticket for that.
- The floor moves again when CI moves to the next LTS.
