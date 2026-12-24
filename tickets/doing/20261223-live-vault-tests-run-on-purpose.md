---
title: The live vault tests run on purpose, never by accident
created: 2026-12-23
priority: normal
assignee: work-laptop
pr:
depends: []
---

## Spec

Four test blocks in `packages/schemas/test` read the operator's real
vault when its folder exists. They skip in silence when it does not:

- `live-import.test.ts:48` and `row-mapping.test.ts:335` read
  `$HOME/vault/main`.
- `vault-check.test.ts:589` and `vault-sweep.test.ts:13,35` read
  `/home/monkey/vault/main`.

CI never runs them, and on athena they run whenever the folder is
there. Their result then depends on the vault's notes that day, not
on the change. `vault-check.test.ts:590` also asserts a check takes
under 200 ms of wall time, which a loaded host can miss.

Census note: `live-import.test.ts` failed 5 CI runs on 2026-12-15 with
`ENOENT scandir /home/runner/vault/main`. All 5 ran on the
`task-import-export` branch, and #35 moved the read into `beforeAll`
before it merged. That failure no longer happens. The silent skips
remain.

Reproduce on demand: on athena, run the suite twice, once with a note
in the vault that breaks a schema. The live blocks fail with no code
change. Run the 200 ms test 20 times while 8 busy loops load the CPU,
and record its times.

- Cover each live check with a fixture vault in the repo, so CI runs
  it.
- Keep the live runs as an explicit command, such as `npm run
  test:live`, that fails when the vault is missing. Never skip.
- Measure the check's speed in a benchmark, not a wall-clock assert.

## Acceptance

- [ ] Before the change, the broken-note run fails. The loaded runs
      miss the 200 ms bound at a recorded rate.
- [ ] No test in `packages/schemas/test` skips on a vault path or
      the host. The root-user skip at `vault-check.test.ts:533` stays:
      root can read a folder with no read bit.
- [ ] Each live check has a fixture twin that CI runs.
- [ ] The live command fails, with a clear message, when the vault is
      missing.

## Outcome

(filled in before moving to done/)
