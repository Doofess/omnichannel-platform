# Issue clean-up (#85, #83, #80, #48) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the deferred minors filed after the reviews of PR #84 (desktop installer), PR #82 (member importer), PR #81 (#78 conflict re-reads) and PR #47 (Android plan 28 follow-ups).

**Architecture:** Three parallel tracks on separate branches and worktrees, each owning disjoint files, merged by the controller into `fix/issue-cleanup` for one PR. No product rule changes; one implementation note in DECISIONS if Task 7b changes the import lock set.

**Tech Stack:** Electron + electron-updater + electron-builder NSIS, React DOM, Vitest; PostgreSQL migrations (Drizzle SQL), the `member-import` CLI; Kotlin/Compose Android.

**Spec:** the issue bodies (`gh issue view 85|83|80|48`) are the spec. The importer spec is `docs/superpowers/specs/2026-11-05-member-importer-design.md`; the installer plan is `docs/superpowers/plans/2026-11-06-desktop-installer.md`.

## Global Constraints

- Workers never edit `docs/WORKLOG.md`, `docs/STATUS.md` or `docs/DECISIONS.md`; the controller writes them once.
- Every commit: `git add <files>`, then `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`, then `git commit` (as separate commands; the commit hook rejects a stale manifest).
- New user-facing copy only where an item cannot be done with existing keys; Hebrew follows `.claude/rules/strings.md`; list every new key (en + he) in the report for the user's review.
- Only Track B runs `test:db`/`test:api` during the parallel phase (one shared local Supabase stack).
- Use LSP for `.kt`/`.ts`/`.sql`; check library APIs (electron-updater, electron-builder NSIS, Compose) with context7 against the installed version.
- Out of scope (stay unticked): #85 live checks (need staging), #83 `VALIDATE CONSTRAINT` (needs a local reset), #48 walkthrough gaps (need fixtures and an emulator session).

## Review Focus

- The uninstaller deletes only `%LOCALAPPDATA%\gymbro-staff-staging-updater`, never `%APPDATA%\gymbro-staff-staging`, and not during an update (`${isUpdated}`).
- The release script still publishes correctly after `shell:false` (dry run passes; a path with spaces works).
- An import apply cannot change any `member_records` column except `couple_id` through the import UPDATE arm; staff updates are unaffected.
- A re-read that lands after a newer one never lowers the held version (desktop).
- Android: a stopped-elsewhere series, a mid-save tab tap, a role switch do not lose or duplicate a write.

---

## Track A — desktop (worktree `C:\dev\wt-desk`, branch `fix/cleanup-desktop`, worker effort medium)

### Task 1: Update UI (#85 items 1 and 5)

**Files:** `apps/desktop/src/renderer/app/App.tsx` (around `<UpdateButton update={update} />`, line ~325), `apps/desktop/src/renderer/update/UpdateDialog.tsx`, `StartupUpdate.tsx`, the ConfirmDialog body; tests beside them.

- [ ] Failing tests: `UpdateButton` is absent while start-up is pending and while "Update required" shows; present after start-up is done. The update dialog renders `UpdateProgress` outside any `<p>` (assert no `p div` nesting).
- [ ] Implement: render the button only when start-up is done and no update is required; give ConfirmDialog a body slot (or a `div` body) so the progress block is not inside `<p className="confirm-body">`.
- [ ] `pnpm test:desktop` green; commit.

### Task 2: Updater service robustness (#85 items 3 and 6)

**Files:** `apps/desktop/src/main/updater.ts` (state `installing` set at ~137, `quitAndInstall` at ~141), its test.

- [ ] Failing test (fake timers): after `quitAndInstall` returns without the app quitting, after 15 s the state becomes `failed`, start-up ends, `quitting` resets.
- [ ] Implement the fallback timer (cleared on `before-quit`).
- [ ] Wire `autoUpdater.logger` to a size-capped file `updater.log` in `app.getPath('userData')` (no new dependency unless electron-log is already installed; a small appending logger with info/warn/error/debug is enough). Test that messages reach the file sink.
- [ ] Tests green; commit.

### Task 3: Uninstall removes the updater cache (#85 item 2)

**Files:** `apps/desktop/electron-builder.yml` (`nsis:`), new `apps/desktop/build/installer.nsh`.

- [ ] Add `nsis.include: build/installer.nsh` with a `customUnInstall` macro: `${ifNot} ${isUpdated}` → `RMDir /r "$LOCALAPPDATA\gymbro-staff-staging-updater"`. Never touch `$APPDATA\gymbro-staff-staging`.
- [ ] Verify live: build a local installer (`npx electron-builder --win --publish never` the way `scripts/desktop-release.mjs` does, without uploading), install silently, launch once, create the updater folder if absent, uninstall silently (`/S`); record that `%LOCALAPPDATA%\gymbro-staff-staging-updater` is gone and `%APPDATA%\gymbro-staff-staging` remains. Stop any launched app by its PID only. Leave nothing installed.
- [ ] Commit.

### Task 4: Import approval list stays current (#83 item 1)

**Files:** `apps/desktop/src/renderer/branch/ImportApproval.tsx`, its test.

- [ ] Failing tests: the list is read again after an approve and when the window regains focus; an approval older than 7 days shows as needing approval again (the server's `IMPORT_STALE` rule, spec §5 step 1); an applied batch leaves the list; a failed read shows the existing load-failed message with Try again.
- [ ] Implement; tests green; commit.

### Task 5: Conflict re-read follow-ups, desktop (#80 items 1-6)

**Files:** `apps/desktop/src/renderer/members/LinkPartnerDialog.tsx`, `AddPackageDialog.tsx`, `UnlinkDialog.tsx`, `apps/desktop/src/renderer/appointments/ConsultantDialog.tsx`, the `useMember` hook, their tests.

- [ ] Failing tests: (a) after a conflict, changing partner or package kind does not lift the member block; only a landed member re-read does (read counter from `useMember`). (b) Two re-reads landing out of order keep the higher version (ConsultantDialog, UnlinkDialog). (c) Plain personal sale is blocked after a conflict until the re-read lands. (d) The "press before the re-read lands" tests for link, sale, unlink and standing forms let the read land and check the next press succeeds. (e) A blocked press whose second read fails shows the read-failed message. (f) UnlinkDialog offers Try again when its first couple read fails.
- [ ] Implement; `pnpm test:desktop` green; commit.

## Track B — release script, database, importer CLI (worktree `C:\dev\wt-db`, branch `fix/cleanup-db`, worker effort high)

### Task 6: Release script robustness (#85 item 4)

**Files:** `scripts/desktop-release.mjs`, `scripts/desktop-release/*` tests.

- [ ] Run `git`, `gh` and `op` with `shell:false` (resolve `npx`/`op` on Windows via `.cmd` where needed); keep paths with spaces working; put the branch name into release notes without cmd interpretation; `--sign` fails early unless `AZURE_SIGN_ENDPOINT`, `AZURE_SIGN_ACCOUNT` and `AZURE_SIGN_PROFILE` are set; push the `desktop-v` tag before creating the release, and on a failure after the tag print the recovery command.
- [ ] Unit tests for argument building and the `--sign` check; `node --test scripts/desktop-release/` green; `node scripts/desktop-release.mjs --version 0.1.5 --dry-run` passes from a clean worktree (uploads nothing). Commit.

### Task 7: Import database guards (#83 items 2 and 3)

**Files:** new migration `supabase/migrations/20261106000100_import_update_guards.sql`; tests under `tests/integration/db/`. Load the `supabase-postgres-best-practices` skill and read `.claude/rules/migrations.md` first.

- [ ] 7a failing test: while `app.import_applying()` is true, an UPDATE of `app.member_records` that changes any column other than `couple_id` (and the columns the existing version/updated-at triggers maintain) is refused; changing only `couple_id` succeeds; staff updates outside an apply are unchanged. Implement with a `BEFORE UPDATE` trigger (RLS cannot limit columns, and `app_api` also serves staff writes, so column grants cannot either).
- [ ] 7b: make `app.import_recheck` also lock the mapped staff's live `staff_role_grants` `FOR SHARE` in id order, placed in the lock order `.claude/rules/migrations.md` prescribes; failing test that a grant revoked by a concurrent transaction before the recheck yields `IMPORT_STALE`, and a revoke attempted during the apply waits. If the rule's lock order makes this deadlock-prone against the staff revoke path, stop and report instead of implementing.
- [ ] `test:db` and the importer tests in `test:api` green; commit. Report the exact spec lines that need updating for 7b (controller edits the spec and DECISIONS).

### Task 8: Importer CLI file safety (#83 items 4 and 5)

**Files:** `packages/member-import/src/paths.ts`, `src/cli.ts`, `src/validate.ts`, tests.

- [ ] `assertOutsideRepo` resolves `fs.realpathSync.native` (symlinks/junctions, an existing parent for new files) and refuses paths inside every checkout of the repository (`git worktree list --porcelain`, plus the main checkout from `git rev-parse --git-common-dir`). Tests with a junction and with a worktree.
- [ ] `validate` writes the report to a temp file in the target folder before the transaction commits and renames it after; a write failure rolls the validation back. Test with an unwritable folder.
- [ ] Tests green; commit.

## Track C — Android (worktree `C:\dev\wt-and`, branch `fix/cleanup-android`, worker effort medium)

### Task 9: Behaviour fixes (#80 item 7, #48 Behaviour)

**Files:** `apps/android/...` `AccountViewModel`, `MoveViewModel`, `SeriesForm`/`Tabs.kt`, retained-model key registry, series conflict handling, `RequestAnswerModel`, `DurationModel`, series steppers, Colours, `StaffCalendarScreen`; Robolectric/unit tests beside them. Read `.claude/rules/android.md`.

- [ ] One failing test per item, then the fix: AccountViewModel remembers a second conflict on the automatic retry as refused; MoveViewModel cannot refresh and send in one press after a conflict and does not read path state while idle-but-stale (M4/N1); a tab tap does not pop past `SeriesForm` while busy (M5); retained-model keys are reference-counted, not released by the first entry (M6); a series stopped elsewhere shows the specific stopped message after a conflict (M7, existing key if one exists); `RequestAnswerModel.shown` drops a request the reload removed; `DurationModel.less/more` guard their bounds and series steppers look disabled when inert; a queued colour pick does not clear the banner while Retry shows; the calendar add button is not covered by the success note.
- [ ] Hand-off over a member overlap: hand-off-specific confirm label (new key, en "Hand off anyway"; Hebrew per strings.md, listed for review).
- [ ] `scripts/android-gate.sh` green; commit.

### Task 10: Tests and generator (#48 Tests, Generator)

- [ ] Make the negative "another member" test fail on a leak; drive the double-tap test through the `Tabs.kt` wiring; test the role-switch `clearBackStack` release; `kotlin.mjs` `emitEnum` throws on a name clash and on a duplicate union property with different enum values (unit tests in `scripts/`).
- [ ] Android gate and `pnpm test:hooks` green; commit.

## Controller — merge, gate, review, docs

### Task 11

- [ ] Merge the three branches into `fix/issue-cleanup`; regenerate the manifest after each merge.
- [ ] Full gate: `pnpm typecheck`, `test`, `test:db`, `test:api`, `test:desktop`, `test:hooks`, `scripts/android-gate.sh`.
- [ ] `/code-review` on the combined diff; fix findings.
- [ ] If 7b landed: update importer spec §5 step 5 and add a DECISIONS implementation note. WORKLOG entry, STATUS line, issue checkboxes ticked; `Closes #N` only for fully ticked issues. PR with auto-merge.

## Outcome (2026-11-06)

Tasks 1-6, 7a, 8, 9, 10 and 11 done; 7b stopped by its own condition (deadlock risk against the staff revoke path, see WORKLOG). Task 3's folder is `apps/desktop/installer/` because `.gitignore` ignores every `build/` directory.
