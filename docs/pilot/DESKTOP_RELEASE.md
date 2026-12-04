# Desktop release runbook (staging)

Releases of the Windows staff app (D359-D365) are built on the operator's own PC and published to the public repository `Doofess/gymbro-desktop-releases`. No GitHub Actions workflow builds them.

## Before the first release

- 1Password is signed in (`op whoami`) and `gh` is signed in (`gh auth status`).
- The repository `Doofess/gymbro-desktop-releases` exists (created once, Task 6 of the installer plan).
- The staging Supabase project `gymbro-staging` is on the Free plan, which pauses after a week without use. If it is paused, restore it from the Supabase dashboard before testing sign-in on a release.
- The 1Password field `PILOT_BRANCH_ID` (item "GymBro staging - API keys") holds the staging branch id `58f26f81-aa11-4fc0-86d5-c71b0c313e2c` since November 7, 2026 (D368); releases built before then carry a placeholder and show no branch screens. Updates do not need it.

## Publishing

```
node scripts/desktop-release.mjs --version X.Y.Z [--dry-run]
```

The script refuses a dirty tree, a HEAD that is on no remote branch, and a version that is not newer than the latest release. Staging releases may come from any pushed branch; the release notes name the commit and branch. The version is not committed: it is passed to the build and recorded in the tag `desktop-vX.Y.Z` and the release `vX.Y.Z`. `--dry-run` builds and checks the files but uploads and tags nothing.

It uploads the installer, its `.blockmap` and `latest.yml`. electron-builder writes dashes for the spaces in the product name in `latest.yml`, while GitHub would store a file with spaces under dots. The script uploads copies with the dashed names that `latest.yml` lists.

## Checking a build before publishing

Playwright cannot start the packaged app with `_electron.launch`, because the build turns off Node's inspect flags (`enableNodeCliInspectArguments: false`).

Use Chromium's debugging port instead:
1. Start `apps/desktop/release/win-unpacked/GymBro Staff Staging.exe` with `--user-data-dir=<a temporary folder>` and `--remote-debugging-port=<port>`. The temporary folder keeps it apart from an installed app.
2. Attach with `chromium.connectOverCDP`.
3. Stop the app by its PID when done.

The build admits every account at the one branch it was built with (`MAIN_VITE_PILOT_BRANCH_ID`). An account of another organization, such as the store-review demo trainer, therefore stops at "the account is waiting for approval" after its code. On November 9, 2026, 0.2.0 was checked this way up to that screen: the sign-in code request and the code check worked against staging. The PIN step needs an account of the built branch, which on staging waits for WhatsApp codes.

## What a release must not hold (D446)

The releases repository is public, so the installer names no customer: no branch or chain name, street, phone number or coordinates beside a branch. The staging API host and Supabase address are in the build and are fine.

Check each release after building it (a dry run is enough) or after publishing:
1. `npx @electron/asar extract "apps/desktop/release/win-unpacked/resources/app.asar" <an empty temporary folder>`. For a published installer, first unpack the `.exe` with 7-Zip (`7z x`, twice: the installer, then `app-64.7z` inside `$PLUGINSDIR`); never run a downloaded installer to inspect it.
2. Search the extracted files for `wa.me/` followed by a digit, the branch's phone numbers, its coordinates, and the branch and chain names in Hebrew and English. The search must come back empty.

The build inlines every `MAIN_VITE_*` variable it is given, so `apps/desktop/.env.staging.op` lists only the values `apps/desktop/src/main/config.ts` reads. `apps/desktop/test/main/noBuiltInBranchDetails.test.ts` guards the two source files that held such values before.

The installer search does not cover what the API serves. The API host is in the build and the API lists every branch without sign-in (`GET /api/v1/public/branches`, except those of demo organizations, D492), so the branch record of the environment a public build points at is public too. Staging therefore holds made-up branch details (D448). That change is built as `pnpm staging:details` (D482, issue #132) and was applied on November 20, 2026, on the user's go-ahead. From when the staging project was running again until that apply, the staging API served the real record: the branch's real name, address and WhatsApp number, and whichever of the service phone, map pin and place id the record held (the command's report names those and the reception phone as one line and does not say which were set; there were no photos), could be read without sign-in by anyone with the staging host, which the public installer holds. The reception phone could not be read that way (checked in the code on November 20, 2026, issue #159): the API's loader has not passed that column on since D411 (`apps/api/src/branch-info/load.ts`), the API contract has no field for it, and the migrations let only the API's own database role run `app.public_branch_info`, in a schema the data API does not list in `supabase/config.toml`. The grants and the exposed schemas on staging itself were not read. When that time began is not known exactly: the project was paused on November 16 and the user said on November 19 that it was running; the restore time was not read from the Supabase dashboard, and no request log was checked for reads in that time. The apply does not recall anything fetched then. A pause and a restore keep the database, so the made-up values are expected to stay; this was not tried, so after a restore read the public branch list on the staging host again. After any staging branch setup, read `GET /api/v1/public/branches` and the branch page on the staging host.

## Installing

Staff download the `.exe` from the releases page and run it. The build is unsigned (D359), so SmartScreen shows "Windows protected your PC": choose "More info", then "Run anyway". It installs per user, with no administrator rights, into `%LOCALAPPDATA%\Programs\gymbro-staff-staging`; user data is `%APPDATA%\gymbro-staff-staging`, which uninstalling keeps. The packaged package name `gymbro-staff-staging` (`extraMetadata.name` in `electron-builder.yml`) decides these folders, the single-instance lock and the updater cache, so a development run (`@omni/desktop`) shares nothing with an installed build. Installed apps then update themselves (icon in the title bar, or automatically at next start).

## Forcing an update

After a release that every PC must have, raise `DESKTOP_MIN_VERSION` on Vercel to that version, then redeploy the API (Vercel → Deployments → Redeploy): Vercel applies environment changes only to new deployments, and the API reads the value when it starts. From the main checkout, which is linked to the project, that is `vercel env update DESKTOP_MIN_VERSION --environment production --value <version> --yes`, run as a command of its own; go on only once it printed `✓ Updated` (the value is a hidden Secret, so `vercel env ls` cannot show it). Then `vercel inspect gymbro-api-staging.vercel.app`, which names the deployment the staging host points at (its `url`, with status Ready; not simply the newest row of `vercel ls`, which can be a failed or unfinished build), and `vercel redeploy <that url>`, which rebuilds the same code with the new value (as on November 21, 2026, issue #156). Then check that `GET /api/v1/auth/configuration` with `x-desktop-version: <an older version>` answers 426 and with the new one 200. Older apps then show "Update required" (D364). Clear the variable and redeploy to lift it; clearing is a `vercel env rm`, which is asked for by name before it is run and takes `--confirm-name`, not `--yes` (`docs/INFRASTRUCTURE.md`, the November 20 update).

## Rollback

Publish a higher version built from the older commit. Never delete a release to roll back: PCs may have half downloaded it.

The one reason to delete a release is that it holds something that must not be public: something the search in "What a release must not hold" finds, or a secret (D447). It is never a way to roll back. In this order:
1. Publish the replacement and run that search on it.
2. Keep a private copy of one older installer for step 5. Letting the installed PCs update to the replacement first is preferred but not required: a PC that updates only after the deletion still updates, downloading the whole installer instead of the difference (below).
3. Ask the user and wait for their answer: a deleted release cannot be brought back, and deleting does not recall copies already downloaded.
4. The owner runs this in their own terminal, outside Claude Code, because the session-wide deny list refuses `gh release delete` for every Claude Code session (owner's ruling, 2026-12-04): `gh release delete v<version> --repo Doofess/gymbro-desktop-releases --cleanup-tag`.
5. Check that `https://github.com/Doofess/gymbro-desktop-releases/releases/latest/download/latest.yml` names the replacement, then update a PC that is on an older version (or install the kept copy and let it update) and look at its update log.

What to expect on a PC with an older version, seen by hand on November 21, 2026 (issue #156: the 0.2.0 installer kept in the main checkout's `apps/desktop/release` folder was installed on the operator's PC, had 0.2.1 installed about 15 s after its start and was running it about 20 s after, found nothing newer, and was then uninstalled): the app reads `latest.yml` from the latest release, cannot fetch the deleted version's `.blockmap` for a partial download, logs "Cannot download differentially, fallback to full download" and downloads the whole installer. Not yet seen, from electron-updater's code: a download of a deleted version that was under way fails, and the next update check starts from `latest.yml` again.

## When signing is ready (W1 closed)

Set `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SIGN_ENDPOINT`, `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE` in the shell (from 1Password) and add `--sign`. Until then `--sign` refuses with "signing is not set up yet (D359)". The signing path is untested; try it with a dry run first.
