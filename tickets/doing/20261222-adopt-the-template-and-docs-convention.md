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

- [ ] `scripts/sync-template.sh --dry-run` against template `main` reports
      no file that differs or is missing.
- [ ] The `Makefile` includes `template.mk` and holds no block that
      `template.mk` owns. CI runs the new checks as steps, with no new job.
- [ ] `scripts/check-doc-layout.sh` prints `docs: ok` with no `--warn` flag
      in the `Makefile`.
- [ ] `README.md` is at most 150 lines with only the four sections.
- [ ] `docs/README.md` links every doc, `docs/adr/` and each package README.
- [ ] Every fact the old README held is in the new README or a doc under
      `docs/`, or the PR names it as stale.
- [ ] `npm test`, `npm run typecheck`, `npm run build` and
      `npm run check:package` pass.
- [ ] `make lint-docs` and `scripts/gate.sh full` pass, and CI is green.

## Outcome
