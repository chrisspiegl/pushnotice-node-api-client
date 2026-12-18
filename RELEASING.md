# Releasing

## Beta (1.0.0-beta.x)

`package.json` has `publishConfig.tag = "next"`, so a plain `npm publish` can never move `latest`. Be explicit anyway:

```sh
npm test && npm run build
npm publish --tag next
```

Install for testing: `npm i pushnotice@next`.

Pushing a `v*` git tag runs `.github/workflows/release.yml`, which publishes to npm too. With `publishConfig.tag = "next"` that stays on `next`.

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
