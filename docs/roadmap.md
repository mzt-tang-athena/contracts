# Roadmap

The themes this repo works toward. The order of work lives in each ticket's
`depends`. Shipped work lives in `tickets/done/`.

## A package per domain

Each shared domain gets its own package under `packages/`. A budget package
for monkey-budget comes next.

## Consumers on the newest range

Consumers move to a new version one at a time, each in its own change. A
consumer that falls behind shows up in `npm outdated`. The notes for each
version are in [the consumer notes](reference/consumers.md).

## Sync that heals itself

One bad change must not block task sync for a client. See
`20261221-sync-survives-a-bad-change`.
