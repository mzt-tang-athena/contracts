---
title: The live vault tests run on purpose, never by accident
created: 2026-12-23
priority: normal
assignee: work-laptop
pr: 45
depends: []
---

## Spec

Four test blocks in `packages/schemas/test` read the operator's real
vault when its folder exists. They skip in silence when it does not:

- `live-import.test.ts:48` and `row-mapping.test.ts:335` read
  `$HOME/vault/main`.
- `vault-check.test.ts:589` and `vault-sweep.test.ts:13,35` read
  `$HOME/vault/main`.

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

- [x] Before the change, the broken-note run fails. The loaded runs
      miss the 200 ms bound at a recorded rate.
- [x] No test in `packages/schemas/test` skips on a vault path or
      the host. The root-user skip at `vault-check.test.ts:533` stays:
      root can read a folder with no read bit.
- [x] Each live check has a fixture twin that CI runs.
- [x] The live command fails, with a clear message, when the vault is
      missing.

## Outcome

Contracts PR 45.

- Before: with a vault at `$HOME/vault/main` holding one note with no
  `created`, the old `live-import` and `row-mapping` blocks failed 5
  tests on unchanged code. With no vault they skipped 11 tests in
  silence.
- Before, loaded: `vault-check` on a generated 6000-note vault, 20
  runs each. With 0 and 8 busy loops, 0 of 20 missed 200 ms, with a
  worst run of 150 ms at 8 loops. With 24 loops the worst was 142 ms. With 48
  loops 1 of 20 missed, at 223 ms. The bound depends on the host, and
  the real vault on athena is still to measure.
- The four live blocks are now four suites in `test/suites`, each
  taking a vault root. `fixture-vault.test.ts` runs them on a
  generated vault in CI, and `npm run test:live` runs them on
  `$HOME/vault/main` or `LIVE_VAULT`.
- `test:live` fails in global setup with a message when the folder is
  missing. A missing `Journal/Daily` folder now fails the journal test.
- The 200 ms assert is gone. `npm run bench` times `vault-check` on a
  2000-note vault: about 2.3 ms for one note and 376 ms for a sweep.
- `no-silent-skips.test.ts` fails on any skip, `runIf`, `todo` or
  `only` call in `test/`, apart from the root-user skip. It found all 5
  old skip sites on the old tests.
- On athena's real vault, `npm run test:live` passed 16 of 16 in about
  3.0 s, and the vault-check sweep took 49 ms, well under the old 200 ms
  assert.
