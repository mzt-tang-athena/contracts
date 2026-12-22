# Release a package

A pushed tag publishes a package to GitHub Packages. The publish workflow,
`.github/workflows/publish.yml`, runs only on a tag.

## Steps

1. Bump the version in the package's `package.json`, and refresh
   `package-lock.json` with `npm install`.
2. For `schemas`, add the version and its change to
   [the consumer notes](../reference/consumers.md#schemas-versions).
3. Open a PR and merge it.
4. Tag the merge commit on `main` with the package's tag, then push the
   tag:

   ```sh
   git switch main && git pull --ff-only
   git tag v0.12.0
   git push origin v0.12.0
   ```

Bump the version before you tag. The workflow fails a tag that does not
match the version.

## Tags

| Package | Tag form | Latest |
| --- | --- | --- |
| `schemas` | `v<version>` | `v0.12.0` |
| `browser-driver` | `browser-driver-v<version>` | `browser-driver-v0.2.0` |
| `vale-rules` | `vale-rules-v<version>` | `vale-rules-v0.2.0` |

## What the workflow does

The workflow has one job per package. The tag prefix picks the job. The
`v*` pattern also catches the package tags, so the `schemas` job runs only
on a tag that holds no `-v`.

Each job runs `npm ci`, the package's tests, the build and `publint`. It
then checks that the tag matches the version in the package's
`package.json`, and publishes with the run's `GITHUB_TOKEN`. The
`vale-rules` job has no build step.

## Publish by hand

From a machine with a `write:packages` token, publish one workspace:

```sh
npm publish --workspace @mzt-tang-athena/schemas
```
