---
title: One bad change cannot block sync
created: 2026-12-21
priority: high
assignee: work-laptop
pr: 47
depends: []
---

## Spec

The sync core in `packages/schemas/src/sync.ts` applies a whole pull
or push batch in one transaction. One change it cannot apply rolls
back the batch, and the cursor never moves. That client then stays
stuck until the data changes.

Ways one change throws today:

- `applyCell` breaks a cell rule or a column schema.
- `clock.seen` raises `StampAheadError` for a stamp over a day ahead.
- `recordPush` checks every stamp before its transaction, so one
  ahead stamp refuses the whole batch.

A stuck log also never heals. Unpushed rows keep their first stamp,
and `pendingChanges` sends the oldest first. Fixing the phone clock,
as the error asks, does not help.

- Apply each change on its own. A change that fails goes to a
  rejected list with its reason, and the rest land.
- The cursor moves past a rejected change. The rejected list is
  kept, so nothing is lost silently.
- A push answer names the rejected changes, so the client can
  restamp or drop them.
- Decide what a client does with a rejected local change: restamp
  with the corrected clock, or park it for the user. Record the
  choice in an ADR.

## Acceptance

- [x] A pull with one bad change lands every other change.
- [x] A push with one ahead stamp lands every other change.
- [x] The cursor moves past a bad change, and a later pull works.
- [x] Each rejected change keeps its reason where a client can read it.
- [x] Tests cover a throwing cell rule, a schema error and an ahead stamp.

## Outcome

PR #47. The core judges each change on its own: applied, stale, or
rejected as `ahead`, `rule` or `schema`. `recordPush` names its
rejections in the push reply, and leaves out an empty list so older
apps still read a clean reply. `applyPull` keeps its rejections in a
new local `rejected` table and moves the cursor. A client restamps an
`ahead` change and heals its clock at the next sync. It parks any other
change for the user, who can retry or drop it. ADR
`20261224-one-bad-change-never-blocks-sync` records the choice. Schemas
moves to 0.13.0; the operator tags it. athena takes 0.13.0 before the
app does. The app's half is monkey-tasks
`20261221-sync-client-survives-a-bad-change`.
