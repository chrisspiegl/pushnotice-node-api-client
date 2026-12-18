# Releasing

## Publishing (beta and stable)

Releases are published by GitHub Actions through npm trusted publishing as a **staged** version. Nothing goes live until a maintainer approves it with 2FA.

1. Commit all changes to `main`.
2. Run `pnpm release`. It bumps the version and pushes a `v*` tag.
3. `.github/workflows/release.yml` runs `npm stage publish`. Prereleases (e.g. `1.0.0-beta.x`) get `--tag next` automatically.
4. Approve the staged version with 2FA on npmjs.com (package → Staged Packages tab → Approve), or run `npm stage approve <stage-id>`.

Install a beta for testing: `npm i pushnotice@next`.

## Promote to latest

When 1.0.0 is final (version bumped, published once):

```sh
npm dist-tag add pushnotice@1.0.0 latest
```

Remove `publishConfig.tag` from `package.json` after that, so later stable releases go to `latest` again.

## Release flow (existing)

- Commit all changes to the `main` branch.
- Run `pnpm release` (`bumpp` + `scripts/release.ts`). This will:
  - merge the `main` branch into the `release` branch
  - create a new release commit and tag
  - push the `release` commit and tag to the remote repository
  - on GitHub, the release is created automatically
  - GitHub Actions publishes the release to npm
