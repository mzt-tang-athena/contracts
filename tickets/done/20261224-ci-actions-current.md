---
title: CI runs current actions, cancels stale runs and passes npm audit
created: 2026-12-24
priority: normal
assignee: work-laptop
pr: 46
depends: []
---

## Spec

The workflows lag project-template's `ci.yml`, the reference shape:

- `ci.yml` and `publish.yml` use `actions/checkout@v4` and
  `actions/setup-node@v4`. The template uses v7 of both.
- `ci.yml` triggers on every push and every pull request, so a branch
  with an open PR runs twice. It has no concurrency block, so a new push
  leaves the older run going. The template triggers on pushes to `main`
  and on pull requests, and cancels a superseded run on any ref but
  `main`.
- Every job sets up Node 26 already, which the Node 26 move needed. The
  ticket keeps it.
- `npm audit` reports one critical finding: vite 8.3.0 to 8.3.6, pulled
  in through vitest, allows remote code execution on a network-exposed
  dev server (GHSA-p4f5-76q4-ffq7). The lockfile holds vite 8.3.4.

Move the lockfile to a vitest and vite that `npm audit` accepts. Keep
the workflows' jobs, steps and Node version as they are, and add no job.

## Acceptance

- [x] `ci.yml` and `publish.yml` use `actions/checkout@v7` and `actions/setup-node@v7` in every job
- [x] `ci.yml` has the template's `on` triggers and concurrency block
- [x] The PR adds no job, and every job still sets up Node 26
- [x] `npm audit` reports no critical or high finding
- [x] The tests, typecheck, build and package check pass on the new lockfile
- [x] The first CI run on the PR is green

## Outcome

Contracts PR 46.

- All 8 checkout and setup-node steps use v7. The five jobs keep Node 26
  and the PR adds none.
- `ci.yml` copies the template's `on` and `concurrency` blocks, so a
  branch with a PR runs once and a new push cancels the older run.
- `npm audit fix --package-lock-only` moved vite from 8.3.4 to 8.4.5,
  with rolldown, postcss and source-map-js following. `package.json`
  and vitest 4.1.12 did not change. `npm audit` reports 0
  vulnerabilities.
- `scripts/gate.sh full` passes on the new lockfile.
