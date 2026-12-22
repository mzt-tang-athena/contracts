---
title: Adopt the template and the docs convention
created: 2026-12-22
priority: normal
assignee: work-laptop
pr: 42
depends: []
---

## Spec

contracts is not on the project-template sync. It has no
`scripts/template-files.txt` and no `template.mk`. It copied
`scripts/gate.sh` and `scripts/changed-paths.sh` from the template by hand,
so it misses the secrets and ticket checks, the push guard, the docs check
and the shared docs. Its `Makefile`, CI and `.vale.ini` hold hand-copied
versions of the template's prose lint setup.

project-template `main` sets one docs layout for every home repo. The
layout is in the template's `docs/reference/docs.md`, and the steps are in
its `docs/guides/adopt-the-template.md`.

Bring the repo onto the template and the convention in one change:

- Take the shared files and `template.mk`. Run the sync twice, so the
  second run moves any Playwright pin. Wire the `Makefile` (`ci`, `lint`,
  `check-records`, `hooks`) and CI the template's way. Add steps to the
  existing `docs` and `code` jobs, and add no new job. Keep `publish.yml`
  working.
- contracts ships `@mzt-tang-athena/vale-rules`. The template installs
  that package from the registry. Decide how contracts lints its own docs,
  and record the choice in an ADR when it carries a trade-off.
- Take the template's Playwright pin only if the repo uses Playwright and
  its tests pass on that version.
- `README.md` keeps at most 150 lines, with a title paragraph and the
  sections Status, Quick start, Develop and Docs.
- Depth moves to `docs/reference/` (task sync core, import and export,
  consumer notes, vault check, each package) and `docs/guides/` (release a
  package). The plan becomes themes in `docs/roadmap.md`.
- `docs/README.md` links every doc, `docs/adr/`, and each
  `packages/*/README.md`, which stay as package readmes.
- `AGENTS.md` keeps only this repo's rules and links the shared ones.

Every fact moves; none is deleted unless it is stale, and the PR says why.

## Acceptance

- [x] `scripts/sync-template.sh --dry-run` against template `main` reports
      no file that differs or is missing.
- [x] The `Makefile` includes `template.mk` and holds no block that
      `template.mk` owns. CI runs the new checks as steps, with no new job.
- [x] `scripts/check-doc-layout.sh` prints `docs: ok` with no `--warn` flag
      in the `Makefile`.
- [x] `README.md` is at most 150 lines with only the four sections.
- [x] `docs/README.md` links every doc, `docs/adr/` and each package README.
- [x] Every fact the old README held is in the new README or a doc under
      `docs/`, or the PR names it as stale.
- [x] `npm test`, `npm run typecheck`, `npm run build` and
      `npm run check:package` pass.
- [x] `make lint-docs` and `scripts/gate.sh full` pass, and CI is green.

## Outcome
The repo took the shared files from project-template `main` at `cf4c698`,
synced twice with `TEMPLATE_DIR` set to a local checkout. A dry run reports
26 match and nothing that differs. No package uses Playwright, so the
second run moved no pin. The `Makefile` includes `template.mk`, and its
`ci` target mirrors CI. CI gained the secrets, ticket move and docs layout
steps in the `docs` job, which now runs `make lint-docs`. CI has no new job,
and `publish.yml` is unchanged.

`write-good` now comes from the v0.4.1 Vale package, as in the template. It
raised the same alerts as the `c9ceca7` clone, so ADR 0003 got an
amendment. This repo lints its docs with the `vale-rules` pack in its
checkout. ADR `20261222-contracts-lints-with-its-own-pack` says why.

`README.md` went from 227 lines and nine sections to 63 lines with Status,
Quick start, Develop and Docs. The sync core, import and export, consumer
notes, vault check and packages moved to `docs/reference/`. The release
steps moved to `docs/guides/release-a-package.md`. The plan became themes
in `docs/roadmap.md`. `docs/README.md` indexes every doc, the package
readmes and `docs/adr/`. `AGENTS.md` keeps three repo rules and links the
shared agent rules.
