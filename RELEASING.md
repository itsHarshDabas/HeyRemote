# Releasing

Publishing is automatic once it's set up: publish a GitHub release and `.github/workflows/publish.yml`
sends the Python package to PyPI and the launcher to npm.

## One-time setup

1. **PyPI (no token needed).** Sign in at https://pypi.org/manage/account/publishing/ and add a
   *pending publisher*: project `heyremote`, owner `itsHarshDabas`, repository `HeyRemote`, workflow
   `publish.yml`, environment `pypi`. Then in this repo: Settings > Environments > New environment > `pypi`.
2. **npm.** Create an *Automation* (or granular, publish-only, 2FA-bypass) token at
   https://www.npmjs.com/settings/~/tokens and add it as the repo secret `NPM_TOKEN`
   (Settings > Secrets and variables > Actions). If npm refuses the first publish from CI, publish once by
   hand: `cd npm && npm publish --access public`.

## Each release

1. Bump the version in `pyproject.toml`, `src/heyremote/__init__.py` and `npm/package.json`.
2. Merge to `main`.
3. Create a release with the tag `vX.Y.Z` (Releases > Draft a new release) and press **Publish**.
