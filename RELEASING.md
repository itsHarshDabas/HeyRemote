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
2. **npm (no token; trusted publishing).** npm only lets you add a trusted publisher to a package that already
   exists, so publish the first version from your own PC once (Windows PowerShell or any terminal):

   ```
   git clone https://github.com/itsHarshDabas/HeyRemote
   cd HeyRemote\npm
   npm login
   npm publish --access public
   ```

   `npm login` opens the browser for your MFA. Then open
   https://www.npmjs.com/package/@itsharshdabas/heyremote/access, under **Trusted Publisher** pick
   **GitHub Actions** and enter: organization or user `itsHarshDabas`, repository `HeyRemote`, workflow
   filename `publish.yml`, environment empty. Every later release publishes to npm from CI with no token.

The APK needs no setup or accounts.

## Each release

1. Bump the version in `pyproject.toml`, `src/heyremote/__init__.py`, `npm/package.json`, `app/package.json` and
   `app/app.json`, and raise `versionCode` in `app/app.json` by one.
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
