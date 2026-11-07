# Desktop release runbook (staging)

Releases of the Windows staff app (D359-D365) are built on the operator's own PC and published to the public repository `Doofess/gymbro-desktop-releases`. No GitHub Actions workflow builds them.

## Before the first release

- 1Password is signed in (`op whoami`) and `gh` is signed in (`gh auth status`).
- The repository `Doofess/gymbro-desktop-releases` exists (created once, Task 6 of the installer plan).
- The staging Supabase project `gymbro-staging` is paused (Free plan). Restore it from the Supabase dashboard before testing sign-in on a release.
- The 1Password field `PILOT_BRANCH_ID` (item "GymBro staging - API keys") holds the staging branch id `58f26f81-aa11-4fc0-86d5-c71b0c313e2c` since November 7, 2026 (D368); releases built before then carry a placeholder and show no branch screens. Updates do not need it.

## Publishing

```
node scripts/desktop-release.mjs --version X.Y.Z [--dry-run]
```

The script refuses a dirty tree, a HEAD that is on no remote branch, and a version that is not newer than the latest release. Staging releases may come from any pushed branch; the release notes name the commit and branch. The version is not committed: it is passed to the build and recorded in the tag `desktop-vX.Y.Z` and the release `vX.Y.Z`. `--dry-run` builds and checks the files but uploads and tags nothing.

It uploads the installer, its `.blockmap` and `latest.yml`. electron-builder writes dashes for the spaces in the product name in `latest.yml`, while GitHub would store a file with spaces under dots. The script uploads copies with the dashed names that `latest.yml` lists.

## Installing

Staff download the `.exe` from the releases page and run it. The build is unsigned (D359), so SmartScreen shows "Windows protected your PC": choose "More info", then "Run anyway". It installs per user, with no administrator rights, into `%LOCALAPPDATA%\Programs\gymbro-staff-staging`; user data is `%APPDATA%\gymbro-staff-staging`, which uninstalling keeps. The packaged package name `gymbro-staff-staging` (`extraMetadata.name` in `electron-builder.yml`) decides these folders, the single-instance lock and the updater cache, so a development run (`@omni/desktop`) shares nothing with an installed build. Installed apps then update themselves (icon in the title bar, or automatically at next start).

## Forcing an update

After a release that every PC must have, raise `DESKTOP_MIN_VERSION` on Vercel to that version, then redeploy the API (Vercel → Deployments → Redeploy): Vercel applies environment changes only to new deployments, and the API reads the value when it starts. Older apps then show "Update required" (D364). Clear the variable and redeploy to lift it.

## Rollback

Publish a higher version built from the older commit. Never delete a release: PCs may have half downloaded it.

## When signing is ready (W1 closed)

Set `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SIGN_ENDPOINT`, `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE` in the shell (from 1Password) and add `--sign`. Until then `--sign` refuses with "signing is not set up yet (D359)". The signing path is untested; try it with a dry run first.
