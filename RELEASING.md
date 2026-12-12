# Releasing

Publishing a GitHub release does everything:

- `.github/workflows/publish.yml` sends the Python package to PyPI (`heyremote`) and the launcher to npm
  (`@itsharshdabas/heyremote`).
- `.github/workflows/android.yml` builds the phone app and attaches `HeyRemote-<tag>.apk` to the release.

## One-time setup

1. **PyPI (no token needed).** Open https://pypi.org/manage/account/publishing/ and under
   "Add a new pending publisher" enter exactly:
   - PyPI project name: `heyremote`
   - Owner: `itsHarshDabas`
   - Repository name: `HeyRemote`
   - Workflow name: `publish.yml`
   - Environment name: `pypi`
2. **npm.** Create a token at https://www.npmjs.com/settings/~/tokens (Generate New Token > Granular Access
   Token, Packages and scopes: Read and write, tick "Bypass two-factor authentication"). Add it at
   https://github.com/itsHarshDabas/HeyRemote/settings/secrets/actions/new with the name `NPM_TOKEN`.

The APK needs no setup or accounts.

## Each release

1. Bump the version in `pyproject.toml`, `src/heyremote/__init__.py`, `npm/package.json` and `app/app.json`.
2. Merge to `main`.
3. Draft a release at https://github.com/itsHarshDabas/HeyRemote/releases/new with tag `vX.Y.Z` on `main` and
   press **Publish**.

## Retrying a release

If a publish job failed (for example before the setup above was done), open
https://github.com/itsHarshDabas/HeyRemote/actions/workflows/publish.yml, press **Run workflow** and pick
`both`, `pypi` or `npm`. For the APK, run https://github.com/itsHarshDabas/HeyRemote/actions/workflows/android.yml
with the tag (e.g. `v0.1.0`).

## About the APK

It is signed with a development key, so Android shows "unknown app" when you install it: allow installs from
your browser or file manager when asked. Each new APK installs over the old one and keeps your pairing.
It is not suitable for the Play Store; that needs `eas build` with your own Expo account and signing key.
