# Contributing

Thanks for your interest in Paser Mini.

## Setup

1. Install Node.js 26.x and npm on Debian/Linux.
2. Install the locked dependencies without lifecycle scripts:

   ```bash
   npm ci --ignore-scripts
   npm rebuild node-pty
   ```

   `node-pty` has no prebuilt Linux binary; the rebuild step is needed for `/ssh` and its tests.

Full prerequisites and test isolation are described in [development and quality checks](docs/development.md).

## Before opening a pull request

Run the full check:

```bash
npm run check
```

It runs the format check (`npm run format` fixes it), lint, the type baseline and the test suite. Behaviour changes need a test.

For the design of the code, see [architecture](docs/ARCHITECTURE.md). For the type-checking baseline, see [type checking](docs/typechecking.md).

## Commits

Use a prefix that matches the change, as in the existing history:

- `feat:` new functionality
- `fix:` a bug fix
- `docs:` documentation only
- `refactor:` a change in structure without a change in behaviour
- `test:` tests only
- `chore:` maintenance

## Releases

1. Move the `Unreleased` entries of `CHANGELOG.md` to a section with the new version and date.
2. Run `npm version <version> --no-git-tag-version` and increase `versionCode` in `package.json`.
3. Commit and push. When CI is green, create the tag with `git tag -a v<version> -m "Paser Mini <version>"` and push it.

## Issues

Use the templates in [`.github/ISSUE_TEMPLATE`](.github/ISSUE_TEMPLATE) for bug reports, features, spikes, tech debt and hotfixes.

For security problems, do not open a public issue. See [SECURITY.md](SECURITY.md).
