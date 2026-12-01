---
paths:
  - "apps/android/**"
---

# Native Android app (plan 26)

- Kotlin, Jetpack Compose, Material 3; Gradle 9.4.1, AGP 9.2.1 on JDK 17. Run Gradle only through `apps/android/gradlew`, never a system Gradle. The project has no `package.json`; the gate is `bash scripts/android-gate.sh` (unit tests, lint, debug APK, three drift checks). Run the unit tests through the gate: on a profile path with a space it points Robolectric at the Maven cache's 8.3 short name, without which every Compose test fails with `UnsatisfiedLinkError` (#260).
- Never edit generated files: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/**` and the strings lookup under `.../strings/` are overwritten. Regenerate from the repo root with `npx -y pnpm@12.4.1 openapi:generate`, `npx -y pnpm@12.4.1 openapi:kotlin` and `npx -y pnpm@12.4.1 strings:kotlin`. Change the Zod contract or `packages/strings` instead.
- App copy comes from the generated `K` lookup, not Android resources. Hebrew is the default and lays out RTL; English is LTR (D143/D144 tokens, yellow never text on white).
- Sign-in is the phone number plus a WhatsApp code, or reception approval, through the public `/auth` routes (`bearer = false`). The app adopts only a session the API minted (`importSession`); there is no email, Google or `omnipilot://` link sign-in. Codes, session tokens and pickup tokens never reach a log, a `toString`, an error text or a test failure message.
- Build values come from `OMNI_*` environment variables (secrets in 1Password, read through `op run`); there is no `google-services.json`. Never print them.
- A new script that must be executable needs `git update-index --chmod=+x` (this checkout has `core.filemode=false`).
- Emulator: the `omni_pixel` device that `setup:android` makes (`environment.md` says how to start it); install with `apps/android/gradlew -p apps/android installDebug`, and reach the host at `10.0.2.2` (API `:8787`, Supabase `:54321`). Local Supabase (Mailpit at `http://127.0.0.1:54324`) is one stack shared by every worktree: check `npx supabase status` before starting it, and never stop it while another worktree uses it.
- Never kill processes by image name (`taskkill /IM`); find the emulator PID and stop only that one.
- Any run on iOS waits for a Mac; Android emulator only.
