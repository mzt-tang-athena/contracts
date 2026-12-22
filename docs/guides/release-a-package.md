# Release a package

A pushed tag publishes a package to GitHub Packages. The publish workflow,
`.github/workflows/publish.yml`, runs only on a tag.

## Steps

1. Bump the version in the package's `package.json`, and refresh
   `package-lock.json` with `npm install`.
2. For `schemas`, add the version and its change to
   [the consumer notes](../reference/consumers.md#schemas-versions).
3. Move the version where the docs name it: the `Status` section of
   `README.md`, and the install lines in `README.md`,
   `docs/reference/consumers.md` and `docs/reference/vault-check.md`.
4. Open a PR and merge it.
5. Tag the merge commit on `main` with the package's tag, then push the
   tag:

   ```sh
   git switch main && git pull --ff-only
   git tag v<version>
   git push origin v<version>
   ```

Bump the version before you tag. The workflow fails a tag that does not
match the version.

## Tags

| Package | Tag form | Example |
| --- | --- | --- |
| `schemas` | `v<version>` | `v0.12.0` |
| `browser-driver` | `browser-driver-v<version>` | `browser-driver-v0.2.0` |
| `vale-rules` | `vale-rules-v<version>` | `vale-rules-v0.2.0` |

`git tag -l` lists every tag pushed so far.

## What the workflow does

The workflow has one job per package. The tag prefix picks the job. The
`v*` pattern also catches the package tags, so the `schemas` job runs only
on a tag that holds no `-v`.

Each job runs `npm ci`, the tests, the build and `publint`. The `schemas`
and `browser-driver` jobs run the tests and the build of every workspace.
The `schemas` job runs `publint` on all three packages. The `vale-rules`
job has no build step. Each job then checks that the tag matches the
version in the package's `package.json`, and publishes with the run's
`GITHUB_TOKEN`.

## Publish by hand

From a machine with a `write:packages` token, publish one workspace:

```sh
npm publish --workspace @mzt-tang-athena/schemas
```
