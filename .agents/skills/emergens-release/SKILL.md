---
name: emergens-release
description: Publish EmergeNS2 from main when asked to push a new version, push a new beta, or release a specific version. Select the version, clean up generated files, push the commit and tag, and verify the GitHub release.
---

# Release EmergeNS2

Use `origin/main` and annotated `vMAJOR.MINOR.PATCH` or `vMAJOR.MINOR.PATCHbN` tags. Both formats publish as regular GitHub releases. Version numbers in conversation can omit the `v`. A plain commit-and-push request uses the normal Git workflow.

## Select the version

Fetch `origin/main` and inspect the remote with `git ls-remote --tags --refs origin`. Compare version components numerically. A stable version sorts above betas at the same base, and the historical `-preview` tag sorts before `b1` at that base. Ignore other tag schemes.

- An exact version from the user takes precedence. Require three nonnegative integer components with no leading zeroes, plus an optional `b` followed by a positive integer with no leading zeroes.
- For a new beta, increment the beta number at the highest version base if it has no stable tag. Start at `b1` if that base has only a legacy preview. If the highest base is already stable, increment its patch and start at `b1`.
- For a new version, promote the highest base to stable if it has only a beta or preview. If the highest base is already stable, increment its patch.
- If there are no version tags, start at `1.0.0b1` for a beta or `1.0.0` for stable.

Check both the local and remote refs before tagging. Reuse an existing tag only to resume or verify the same release commit. Treat any other collision as a version conflict.

## Prepare and publish

1. Review tracked and untracked changes. Remove confirmed temporary outputs, such as generated Playwright reports, and keep source files, fixtures, local databases, and dependency caches. Use scoped cleanup with a dry run. Verify generated contracts and status, run `pnpm check`, `pnpm test`, and `cargo test --workspace --locked`, and review the staged diff.
2. Bring the intended changes onto `main` with `origin/main` incorporated. Commit the changes and check that `git status --short` is empty. Create an annotated tag on that commit. Push `main` and the selected tag together with `git push --atomic origin main refs/tags/<tag>`. Use the explicit tag ref and a normal, non-force push.
3. Follow the tagged run of [the desktop release workflow](../../../.github/workflows/release-desktop.yml). Verify the remote tag points to the release commit, `origin/main` contains it, and GitHub shows a regular release with both Windows downloads, the Linux AppImage and archive, their checksums, and the workbench link. Follow the [Pages deploy](../../../.github/workflows/pages.yml) for the pushed `main` commit independently of the desktop release.
4. Follow [Release macOS](../../../.github/workflows/release-macos.yml) for the same tag and verify it adds the universal disk image and checksum. Retry failed jobs in that run to reuse completed jobs, or start a fresh macOS-only run with `gh workflow run release-macos.yml --ref <tag>`. If runners remain unavailable, report the published release URL and the pending macOS download. A published version or tag stays attached to its original commit.
