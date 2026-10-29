# Native Android app, plan 1: foundation — Implementation Plan (plan 26)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A native Kotlin/Jetpack Compose Android app under `apps/android` that signs a person in (email + password, Google), verifies their phone by WhatsApp code, walks the same admission gate as the Expo app, shows the five-tab shell with a working Account tab and a working Inbox tab, and receives push notifications through Firebase Cloud Messaging (FCM), with the API client generated from an OpenAPI 3.1 document that is itself generated from the Zod contract, and the Hebrew/English strings generated from `packages/strings`.

**Architecture:**
- **Contract and generation (TypeScript side):** `packages/api-contract` gains the device schemas that only lived in the API route, a route manifest for the foundation endpoints, and a generator that writes `packages/api-contract/openapi.json` (OpenAPI 3.1, open enums collapsed to `enum` + `x-open-enum`). A second generator writes Kotlin `@Serializable` models from that document into the Android tree. A third generator, in `packages/strings`, writes the two catalogs, the error table and the three Hebrew forms as a Kotlin lookup. All three outputs are committed and each has a drift test, so the Gradle build never needs Node.
- **Android app (`apps/android`, one Gradle module `app`, Kotlin package `dev.omni.pilot`):** manual constructor injection from one `AppGraph` (no Hilt). Layers: `api` (OkHttp call layer + generated models), `auth` (supabase-kt session, Keystore-sealed storage, deep links), `gate` (pure next-screen function), `strings`, `ui` (Material 3 themed with the D143/D144 tokens, live RTL), `push` (FCM registration, notification building), `inbox`, `account`. Navigation is one `NavHost`: a gate graph (sign-in, new password, phone, desk-pending, form of address, pending) and a tabs graph (home, appointments, branch, inbox, account). Home, appointments and branch are placeholder screens in this plan.
- **Server (`apps/api`):** the device register route accepts transport `fcm` with per-transport token validation; the worker gets an `FcmPushTransport` (FCM HTTP v1, service-account JWT exchanged for an access token with `node:crypto`, no new dependency) behind a `RoutingPushTransport` that picks the transport per device; receipts stay Expo-only. The Expo app and iOS keep Expo Push (D268).
- **Firebase** is initialised programmatically from `BuildConfig` values (no `google-services.json`, no Google Services Gradle plugin) and is used for messaging only.

**Tech Stack** (versions checked against Maven Central / Google Maven on 2026-10-29): Kotlin 2.4.21 (AGP 9's built-in Kotlin; the `org.jetbrains.kotlin.plugin.compose` and `org.jetbrains.kotlin.plugin.serialization` plugins at 2.4.21 put that KGP on the classpath), Jetpack Compose BOM 2026.09.00 (ui 1.12.1, material3 1.4.0), Navigation Compose 2.10.2, activity-compose 1.13.0, lifecycle 2.11.0, kotlinx-serialization-json 1.12.0, kotlinx-coroutines 1.11.0, OkHttp 5.5.1, supabase-kt 3.8.0 (`auth-kt`; Ktor 3.5.1 `ktor-client-okhttp` engine, the version supabase-kt 3.8.0 is built with), Credential Manager 1.6.0 (`credentials`, `credentials-play-services-auth`) + `googleid` 1.2.1, `firebase-messaging` 26.0.1, DataStore Preferences 1.3.0, appcompat 1.8.0, core-ktx 1.19.1; AGP 9.2.1, Gradle 9.4.1 wrapper, JDK 17, compileSdk 37, build-tools 37.0.0, targetSdk 36, minSdk 26. Tests: JUnit 4.13.2, Robolectric 4.17 pinned to SDK 35 (SDK 36/37 need JDK 21), Compose `ui-test-junit4` 1.12.1, `mockwebserver3` 5.5.1, Turbine 1.2.1, `kotlinx-coroutines-test` 1.11.0, androidx.test `core` 1.7.0 / `ext:junit` 1.3.0. TypeScript side: zod 4.6.7 `z.toJSONSchema`, `tsx` 4.23.15, Vitest. Not used: openapi-generator (its Kotlin target emits an empty class for an enum-or-string union, checked on 7.26.0), Hilt, Coil, Navigation 3.

**Spec:**
- D253 (Kotlin for Android, OpenAPI-generated client, strings exported from `packages/strings`, Expo app stays the fallback until parity), D256 (order), D119 (store apps older than the API must keep working: tolerant responses), D145 (every role in one app), D143/D144 (look, theme switch), D149/D152 (form of address), D091–D098 and D200–D203 (sign-up, phone step, desk approval, activity), D108–D111/D172/D179 (notifications, lock screen), D176 as amended by D268, D199 (secrets in 1Password), G5 (target API 36+).
- New decisions committed with this plan (user answers of 2026-10-29): D267 (foundation scope and Android stack), D268 (FCM HTTP v1 with a user-created Firebase project; amends D176), D269 (email + password and Google sign-in via Credential Manager), D270 (OpenAPI 3.1 generated from the Zod contract, Kotlin models generated from it, thin hand-written call layer), D271 (strings as a generated Kotlin lookup), D272 (password reset and sign-up confirmation return to the app by the `omnipilot://` scheme; new-password screen).
- Behaviour reference, the Expo files each Kotlin file ports:
  - gate: `apps/mobile/src/gate.ts` (`nextRoute`, `shouldRedirect`, `GATE_ROUTES`) and `apps/mobile/test/gate.test.ts`;
  - phone: `apps/mobile/src/auth/phone.ts` (`normalizePhone`), `apps/mobile/src/app/(onboarding)/phone.tsx` (countdown, desk-instead, verify → adopt → admission → `me`), `apps/mobile/src/auth/useActions.ts` (`useIdempotentCall` reuse rules), `apps/mobile/src/auth/errors.ts` (`useErrorText`, `retryAfter`);
  - sign-in: `apps/mobile/src/app/(auth)/sign-in.tsx` (modes signIn/signUp, forgot password, Google button rule), `apps/mobile/src/session/` (`sessionEnd.ts` `endsSession`, `adoptSession`), `apps/mobile/src/auth/useSignOutAction.ts`;
  - onboarding: `(onboarding)/form-of-address.tsx`, `desk-pending.tsx`, `pending.tsx`;
  - shell and account: `apps/mobile/src/app/(tabs)/_layout.tsx`, `account.tsx`, `apps/mobile/src/i18n/LocaleProvider.tsx` (`directionLang`), `packages/client-core/src/theme.ts`, `roles.ts`;
  - inbox: `apps/mobile/src/app/(tabs)/inbox/index.tsx`, `[id].tsx`;
  - API: `packages/api-client/src/client.ts` (`call`, `ApiProblem`, `ApiNetworkError`, header names, 30 s timeout, "Contract drift"), `packages/api-client/src/idempotency.ts`, `packages/api-contract/src/*.ts`, `apps/api/src/routes/devices.ts`, `apps/api/src/notify/expo.ts`, `apps/api/src/worker/push.ts`, `apps/api/src/worker/main.ts`;
  - strings: `packages/strings/src/index.ts` (`t`, `errorMessage`, `formFor`, `ISOLATED_ARGS`, missing-arg rule), `packages/strings/test/strings.test.ts`.

## Global Constraints

- Build pins: Gradle 9.4.1 wrapper, AGP 9.2.1 with its built-in Kotlin (never apply `org.jetbrains.kotlin.android`; never set `android.builtInKotlin` or `android.newDsl`), the `org.jetbrains.kotlin.plugin.compose` and `org.jetbrains.kotlin.plugin.serialization` plugins at 2.4.21 declared `apply false` in the root `plugins {}` block so KGP 2.4.21 replaces the bundled 2.2.10, `compileOptions` Java 17 and `kotlin { compilerOptions { jvmTarget = JVM_17 } }`, compileSdk 37, `buildToolsVersion = "37.0.0"`, targetSdk 36, minSdk 26, `applicationId` `dev.omni.pilot`, debug `applicationIdSuffix ".dev"` and `versionNameSuffix "-dev"`. Robolectric tests run with `src/test/resources/robolectric.properties` = `sdk=35`. No `google-services.json`, no `com.google.gms.google-services` plugin, no Hilt, no Ktor client outside supabase-kt's own engine. Fallback if KGP 2.4.21 does not load beside AGP 9.2.1 (the upgrade path is documented, not yet built here): AGP 9.5.0, which ships a newer bundled KGP; record it as a ruling.
- `apps/android` has no `package.json` (pnpm globs `apps/*`). Gradle runs only through `apps/android/gradlew`. Never stop processes by name; `./gradlew --stop` stops daemons.
- Every TypeScript change keeps the repo gate green: `bash scripts/gate.sh` (typecheck, db, api, domain, mobile, hooks) and `pnpm test:desktop`. Android evidence is `bash scripts/android-gate.sh` (unit tests, lint, assembleDebug, generated-file drift).
- Generated files are committed and never edited by hand: `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/*.kt`, `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`. Each carries a `// Generated by <script>; do not edit.` first line (JSON: `"x-generated-by"`).
- Responses are tolerant: Kotlin `Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }`; every open enum is a `@JvmInline value class` over `String` with known constants, never a Kotlin `enum class`. Requests are strict: absent optionals are omitted, unknown keys are never sent.
- Header names as the TypeScript client sends them: `authorization: Bearer <jwt>`, `x-acting-role`, `idempotency-key` (32 lowercase hex from 16 random bytes), `accept: application/json`, `content-type: application/json`. API timeout 30 s. `UNAUTHENTICATED` and `SESSION_REVOKED` from any call end the session (single in-flight sign-out).
- Strings: Hebrew default, English secondary; the form of address comes from the account, never the device; args named `phone`, `email`, `code` are wrapped in U+2066 … U+2069; a missing arg throws in debug builds and renders `{name}` in release builds. No `sms`/`מסרון` anywhere.
- Look: D143 tokens from `packages/client-core/src/theme.ts` copied exactly (light `bg #FFFFFF`, `surface #F5F5F3`, `text #111111`, `muted #595959`, `border #E3E3E0`, `accent #FFC800`, `onAccent #111111`, `danger #B42318`, `success #067647`; dark `bg #0B0B0B`, `surface #171717`, `text #F5F5F5`, `muted #A6A6A6`, `border #2C2C2C`, `accent #FFC800`, `onAccent #111111`, `danger #F97066`, `success #47CD89`); yellow is never text on white; 44 dp minimum touch targets; theme preference light/dark/system, default system.
- Secrets and config: nothing secret in the repo. Build-time values come from environment variables read in `build.gradle.kts` (`OMNI_API_URL`, `OMNI_SUPABASE_URL`, `OMNI_SUPABASE_PUBLISHABLE_KEY`, `OMNI_PILOT_BRANCH_ID`, `OMNI_GOOGLE_WEB_CLIENT_ID`, `OMNI_FIREBASE_PROJECT_ID`, `OMNI_FIREBASE_APP_ID`, `OMNI_FIREBASE_API_KEY`, `OMNI_FIREBASE_SENDER_ID`); debug defaults are the emulator addresses `http://10.0.2.2:8787` and `http://10.0.2.2:54321`, everything else defaults to `""`. Worker secrets (`FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON_B64`) are read from the environment only. Push tokens are never logged, never shown, never part of an error.
- No live WhatsApp, SMS, Meta or FCM message is sent to a real device during this plan without the user's go-ahead; the emulator walkthrough uses `VERIFY_MODE=dev` (code `123456`) and the local stack. Firebase project creation, Google OAuth client creation and Supabase dashboard redirect URLs are the user's actions; the plan documents them and keeps every path working while they are absent (push disabled, Google button hidden).
- Docs and JSON keep their original line endings (hook); `docs/DECISIONS.md` has mixed endings, so its rows are appended with a byte-level script, not `Edit`.

## Review Focus

1. A response from a newer API carrying an unknown enum value (for example `Me.branches[].admission = "paused"`) or an unknown JSON key must decode and the gate must treat the unknown admission as "not admitted" (D119). Test added to Task 3 (`unknown enum value decodes to its string`) and Task 6 (`gate: unknown admission value sends to pending`).
2. A push data message that arrives after the account on the device changed (sign-out and sign-in as someone else) must open the inbox safely: the detail call answers `NOT_FOUND` and the screen shows `inbox.gone`, never another account's data, and the notification is cleared. Test added to Task 9 (`a tap for a notification the account cannot read shows inbox.gone`).
3. A recovery deep link whose tokens are expired or malformed must not adopt a session: the new-password screen shows `resetPassword.linkInvalid` and the gate stays on sign-in. Test added to Task 5 (`an invalid recovery link leaves the session signed out`).
4. The FCM token rotates while nobody is signed in: `onNewToken` must store the token and register it on the next sign-in, not call the API without a bearer token. Test added to Task 9 (`a token that rotates while signed out is registered after sign-in`).
5. A stalled connection on a code-issue request (server floor 2.5 s, client timeout 30 s): the client raises `ApiNetworkError` after 30 s, the screen keeps the same idempotency key for the retry, and the countdown never starts from a failed issue. Test added to Task 3 (`a stalled response becomes ApiNetworkError after the timeout`) and Task 6 (`a failed issue keeps the key and does not start the countdown`).

---

### Task 1: Gradle project, theme tokens, repo plumbing and the Android gate

**Files:**
- Create: `apps/android/settings.gradle.kts`, `apps/android/build.gradle.kts`, `apps/android/gradle.properties`, `apps/android/gradle/libs.versions.toml`, `apps/android/gradle/wrapper/gradle-wrapper.properties` (+ `gradle-wrapper.jar`), `apps/android/gradlew`, `apps/android/gradlew.bat`, `apps/android/app/build.gradle.kts`, `apps/android/app/proguard-rules.pro`, `apps/android/app/src/main/AndroidManifest.xml`, `apps/android/app/src/main/res/xml/network_security_config_debug.xml` (under `src/debug/res/xml/`), `apps/android/app/src/main/res/values/{themes.xml,strings.xml}`, `apps/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` + adaptive icon drawables copied from `apps/mobile/assets/images/android-icon-*.png`, `apps/android/app/src/main/kotlin/dev/omni/pilot/{PilotApp.kt,MainActivity.kt,AppGraph.kt,BuildInfo.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/theme/{Tokens.kt,Theme.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/theme/TokensTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/MainActivityTest.kt`, `apps/android/README.md`, `scripts/android-gate.sh`
- Modify: `.gitignore` (append), `.gitattributes` (append), `scripts/gate.sh:18` (optional Android block)

**Interfaces:**
- Produces: `object Tokens { val light: OmniColors; val dark: OmniColors }` with `data class OmniColors(bg, surface, text, muted, border, accent, onAccent, danger, success: Color)`; `val LocalOmniColors: ProvidableCompositionLocal<OmniColors>`; `@Composable fun OmniTheme(preference: ThemePreference, layoutDirection: LayoutDirection, content)`; `enum class ThemePreference { light, dark, system }`; `object BuildInfo { apiUrl, supabaseUrl, supabasePublishableKey, pilotBranchId, googleWebClientId, firebase: FirebaseValues?, debug: Boolean }` read from `BuildConfig`; `class AppGraph(app: Application)` (empty holder that later tasks fill); `PilotApp : Application` exposing `val graph: AppGraph`.
- Consumes: nothing.

- [ ] **Step 1: Repo plumbing**

Append to `.gitignore`:
```
# Native Android (apps/android)
apps/android/.gradle/
apps/android/**/build/
apps/android/local.properties
apps/android/.idea/
apps/android/.kotlin/
*.apk
*.aab
*.keystore
*.jks
```
Append to `.gitattributes`:
```
apps/android/gradlew text eol=lf
*.bat text eol=crlf
*.jar binary
```

- [ ] **Step 2: Write the project files**

`settings.gradle.kts`: `pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }`, `dependencyResolutionManagement { repositories { google(); mavenCentral() } }`, `rootProject.name = "omni-android"`, `include(":app")`. Wrapper `distributionUrl` = Gradle 9.4.1 `-bin`. `gradle.properties`: `org.gradle.jvmargs=-Xmx3g`, `android.useAndroidX=true`, `kotlin.code.style=official`, `org.gradle.configuration-cache=true`.

`gradle/libs.versions.toml` pins: agp 9.2.1, kotlin 2.4.21, composeBom 2026.09.00, navigation 2.10.2, activityCompose 1.13.0, lifecycle 2.11.0, kotlinxSerialization 1.12.0, coroutines 1.11.0, okhttp 5.5.1, supabase 3.8.0, ktor 3.5.1, credentials 1.6.0, googleid 1.2.1, firebaseMessaging 26.0.1, datastore 1.3.0, appcompat 1.8.0, coreKtx 1.19.1, junit 4.13.2, robolectric 4.17, turbine 1.2.1, mockwebserver3 5.5.1, androidxTestCore 1.7.0, androidxTestExt 1.3.0. Plugins: `com.android.application` 9.2.1, `org.jetbrains.kotlin.plugin.compose` 2.4.21, `org.jetbrains.kotlin.plugin.serialization` 2.4.21. The root `build.gradle.kts` declares all three `apply false`.

`app/build.gradle.kts`: plugins `com.android.application`, `org.jetbrains.kotlin.plugin.compose`, `org.jetbrains.kotlin.plugin.serialization` (no `kotlin.android`: AGP 9 compiles Kotlin itself); `namespace = "dev.omni.pilot"`; `compileSdk = 37`; `buildToolsVersion = "37.0.0"`; `defaultConfig { applicationId = "dev.omni.pilot"; minSdk = 26; targetSdk = 36; versionCode = 1; versionName = "0.0.1"; testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner" }`; a local `fun env(name: String, default: String = "") = System.getenv(name) ?: default` and `buildConfigField("String", "API_URL", "\"${env("OMNI_API_URL", "http://10.0.2.2:8787")}\"")` etc. for all nine values (the two URL defaults only in `debug`, release defaults `""`); `buildTypes.debug { applicationIdSuffix = ".dev"; versionNameSuffix = "-dev"; isDebuggable = true }`; `buildFeatures { compose = true; buildConfig = true }`; `compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }`; `kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }`; `testOptions.unitTests.isIncludeAndroidResources = true`; dependencies from the catalog (Compose BOM, material3, ui-tooling-preview, navigation-compose, activity-compose, lifecycle-viewmodel-compose, lifecycle-runtime-compose, appcompat, core-ktx, kotlinx-serialization-json, coroutines-android, okhttp, datastore-preferences; test: junit, robolectric, compose ui-test-junit4, ui-test-manifest (debugImplementation), turbine, mockwebserver3, coroutines-test, androidx test core/ext-junit). `src/test/resources/robolectric.properties` holds `sdk=35`. supabase-kt, credentials, googleid and firebase-messaging are added in the tasks that use them.

`AndroidManifest.xml`: `<uses-permission android:name="android.permission.INTERNET"/>`, `<application android:name=".PilotApp" android:supportsRtl="true" android:theme="@style/Theme.Omni" android:icon="@mipmap/ic_launcher" android:label="@string/app_name" android:networkSecurityConfig="@xml/network_security_config">` (the debug source set supplies `network_security_config.xml` allowing cleartext to `10.0.2.2` only; the main source set supplies one with `cleartextTrafficPermitted="false"`), `MainActivity` exported with the `MAIN`/`LAUNCHER` intent filter and `android:windowSoftInputMode="adjustResize"`, `android:configChanges` not set (locale changes recreate). `res/values/strings.xml` holds only `app_name` = `GymBro (dev)`; `themes.xml` defines `Theme.Omni` as `Theme.AppCompat.DayNight.NoActionBar` with `windowLightStatusBar` handled by Compose.

- [ ] **Step 3: Write the failing token test**

`TokensTest.kt` (JUnit, no Android runtime):
```kotlin
@Test fun `light and dark tokens match packages client-core theme`() {
    assertEquals(Color(0xFFFFFFFF), Tokens.light.bg); assertEquals(Color(0xFFF5F5F3), Tokens.light.surface)
    assertEquals(Color(0xFF111111), Tokens.light.text); assertEquals(Color(0xFF595959), Tokens.light.muted)
    assertEquals(Color(0xFFE3E3E0), Tokens.light.border); assertEquals(Color(0xFFFFC800), Tokens.light.accent)
    assertEquals(Color(0xFF111111), Tokens.light.onAccent); assertEquals(Color(0xFFB42318), Tokens.light.danger)
    assertEquals(Color(0xFF067647), Tokens.light.success)
    assertEquals(Color(0xFF0B0B0B), Tokens.dark.bg); assertEquals(Color(0xFF171717), Tokens.dark.surface)
    assertEquals(Color(0xFFF5F5F5), Tokens.dark.text); assertEquals(Color(0xFFA6A6A6), Tokens.dark.muted)
    assertEquals(Color(0xFF2C2C2C), Tokens.dark.border); assertEquals(Color(0xFFFFC800), Tokens.dark.accent)
    assertEquals(Color(0xFF111111), Tokens.dark.onAccent); assertEquals(Color(0xFFF97066), Tokens.dark.danger)
    assertEquals(Color(0xFF47CD89), Tokens.dark.success)
}
@Test fun `the material scheme never puts yellow under white text`() {
    for (c in listOf(Tokens.light, Tokens.dark)) { val s = c.toColorScheme(); assertEquals(c.onAccent, s.onPrimary); assertEquals(c.accent, s.primary) }
}
```
`MainActivityTest.kt` (Robolectric + `createAndroidComposeRule<MainActivity>()`): `app starts and shows the sign-in title placeholder` asserting a node with test tag `root` exists.

- [ ] **Step 4: Run, expect compile failure**

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.ui.theme.TokensTest' 2>&1 | tail -15`
Expected: FAIL, `Unresolved reference: Tokens`.

- [ ] **Step 5: Implement `Tokens.kt`, `Theme.kt`, `BuildInfo.kt`, `AppGraph.kt`, `PilotApp.kt`, `MainActivity.kt`**

`Tokens.kt`: `data class OmniColors(...)`, `object Tokens` with the two value sets above, `fun OmniColors.toColorScheme(dark: Boolean): ColorScheme` (`primary = accent`, `onPrimary = onAccent`, `background = bg`, `surface = surface`, `onBackground = text`, `onSurface = text`, `onSurfaceVariant = muted`, `outline = border`, `error = danger`, `onError = if (dark) Color(0xFF0B0B0B) else Color.White`, rest from `lightColorScheme()`/`darkColorScheme()`). `Theme.kt`: `enum class ThemePreference { light, dark, system }`, `LocalOmniColors`, `OmniTheme(preference, layoutDirection, content)` resolving `system` with `isSystemInDarkTheme()`, providing `LocalLayoutDirection`, `LocalOmniColors` and `MaterialTheme(colorScheme = …, typography = Typography())`. `MainActivity : AppCompatActivity` calls `enableEdgeToEdge()` and `setContent { OmniTheme(ThemePreference.system, LayoutDirection.Ltr) { Box(Modifier.fillMaxSize().testTag("root")) } }` (Task 7 replaces the body). `BuildInfo` maps `BuildConfig` fields; `firebase` is null when any of the four Firebase values is empty.

- [ ] **Step 6: Run the two tests**

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest 2>&1 | tail -8`
Expected: `BUILD SUCCESSFUL`, 3 tests passed.

- [ ] **Step 7: Write `scripts/android-gate.sh` and the README**

`scripts/android-gate.sh` (bash, `set -o pipefail`): sets `ANDROID_HOME="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"` (Windows path converted with `cygpath -u` when present), checks `java -version` is 17, writes `apps/android/local.properties` with `sdk.dir` when absent, exports `OMNI_SUPABASE_PUBLISHABLE_KEY` from `npx supabase status -o env 2>/dev/null | grep PUBLISHABLE_KEY` when unset, then runs from `apps/android`: `./gradlew --no-daemon -q testDebugUnitTest lintDebug assembleDebug` with logs in `$GATE_LOG_DIR` (same convention as `scripts/gate.sh`), prints `android: tests ok|FAILED`, the test count from `app/build/test-results/testDebugUnitTest/*.xml` (sum of `tests=` minus `failures=`), and then runs the drift checks of Tasks 2–4 (`node scripts/openapi/check.mjs`, added there). `scripts/gate.sh` gets, after the hooks block: `if [ "${GATE_ANDROID:-0}" = "1" ]; then bash scripts/android-gate.sh || fail=1; fi`.

`apps/android/README.md`: how to run (emulator `omni_pixel`, local stack per `apps/mobile/README.md` steps 2–3, `bash scripts/android-gate.sh`, `./gradlew installDebug`, the nine env names and that the debug build needs only the publishable key), what is generated and how to regenerate (`pnpm openapi:generate`, `pnpm openapi:kotlin`, `pnpm strings:kotlin` from Tasks 2–4), the user actions (Firebase project, Google OAuth client ids, Supabase redirect URLs) and that the app runs without them.

- [ ] **Step 8: Run the Android gate**

Run: `bash scripts/android-gate.sh 2>&1 | tail -6`
Expected: `android: tests ok`, `3 tests`, `BUILD SUCCESSFUL` for lint and assembleDebug, `apps/android/app/build/outputs/apk/debug/app-debug.apk` exists.

- [ ] **Step 9: Commit**

```bash
git add .gitignore .gitattributes scripts/android-gate.sh scripts/gate.sh apps/android
git -c core.safecrlf=false commit -m "feat(android): Gradle project, D143 theme tokens and the Android gate"
```

---

### Task 2: Device schemas in the contract, route manifest and the OpenAPI 3.1 generator

**Files:**
- Create: `packages/api-contract/src/devices.ts`, `packages/api-contract/src/openapi/manifest.ts`, `packages/api-contract/src/openapi/build.ts`, `packages/api-contract/openapi.json`, `scripts/openapi/generate.ts`, `scripts/openapi/check.mjs`, `packages/api-contract/test/devices.test.ts`, `packages/api-contract/test/openapi.test.ts`
- Modify: `packages/api-contract/src/index.ts` (export devices and openapi), `packages/api-contract/src/requests.ts:14` (export `PHONE_E164`), `apps/api/src/routes/devices.ts:17-28` (import schemas; per-transport token check), `packages/api-client/src/client.ts` (three device methods), `package.json` (scripts `openapi:generate`, `openapi:check`), `apps/api/test/devices.test.ts` (fcm cases)

**Interfaces:**
- Produces (contract): `RegisterDeviceBody = z.strictObject({ platform: z.enum(['android','ios']), transport: z.enum(['expo','fcm']), token: z.string().min(1).max(512), permission_state: z.enum(['granted','denied','unknown']), expected_version: z.number().int().min(1).optional() })`; `RevokeDeviceBody = z.strictObject({ expected_version: z.number().int().min(1) })`; `DeviceRegistered = z.object({ device_id: z.string(), state: openEnum(['active','revoked','invalid']), version: z.number().int() })`; `DeviceRevoked = z.object({ id, state, version })`; `Device = z.object({ id, installation_id, platform, transport, permission_state, state, last_seen_at: z.string().nullable(), created_at, revoked_at: z.string().nullable(), version })`; `PUSH_TOKEN_SHAPES: Record<'expo'|'fcm', RegExp>` = `{ expo: /^ExponentPushToken\[[A-Za-z0-9_-]+\]$/, fcm: /^[A-Za-z0-9_:.-]{32,512}$/ }`; `isPushTokenValid(transport, token): boolean`.
- Produces (manifest): `type Route = { method: 'GET'|'POST'|'PUT'; path: string; operationId: string; summary: string; auth: 'bearer'|'none'; actingRole: boolean; idempotent: boolean; pathParams?: string[]; query?: z.ZodObject; body?: z.ZodType; response: { kind: 'one'|'list'; schema: z.ZodType; status?: number } }`; `export const ROUTES: Route[]` covering exactly: `GET /auth/configuration`, `GET /me`, `PUT /me/signup-profile`, `PATCH /me/preferences`, `POST /auth/signout`, `POST /auth/phone-challenges`, `POST /auth/phone-challenges/{challenge_id}/verify`, `POST /auth/desk-verification`, `POST /auth/desk-verification/withdraw`, `POST /me/admission-checks`, `PUT /me/devices/{installation_id}/push-token`, `GET /me/devices`, `POST /me/devices/{id}/revoke`, `GET /branches/{branch_id}/me/notifications`, `GET /branches/{branch_id}/me/notifications/{id}`, `POST /branches/{branch_id}/me/notifications/{id}/read`, `GET /operations/{id}`.
- Produces (document): `buildOpenApi(routes: Route[]): OpenApiDocument` returning OpenAPI 3.1.0 with `components.schemas` named after the contract export (`Me`, `Problem`, …), `components.securitySchemes.bearer`, `components.parameters` for `XActingRole`, `IdempotencyKey`, `XRequestId`, `components.responses.Problem` (`application/problem+json`), every operation with its `operationId`, parameters, `requestBody` (`required: true`), `200` response (`Ok` or `OkList` envelope) and `default` → `Problem`. Open enums (`z.union([z.enum([...]), z.string()])`) are collapsed to `{ type: 'string', enum: [...], 'x-open-enum': true }`.
- Produces (client): `api.registerDevice(installationId: string, body: RegisterDeviceBody, m?: Mutation): Promise<DeviceRegistered>`, `api.devices(): Promise<Device[]>`, `api.revokeDevice(id: string, body: RevokeDeviceBody, m?: Mutation): Promise<DeviceRevoked>`.
- Consumes: the existing contract exports and `Ok`/`OkList`/`Problem` from `envelope.ts`.

- [ ] **Step 1: Failing contract tests**

`packages/api-contract/test/devices.test.ts`:
```ts
it('accepts an expo token only for transport expo and an fcm token only for transport fcm', () => {
  expect(isPushTokenValid('expo', 'ExponentPushToken[abc_-1]')).toBe(true);
  expect(isPushTokenValid('fcm', 'ExponentPushToken[abc_-1]')).toBe(false);
  expect(isPushTokenValid('fcm', 'c' .repeat(40) + ':APA91b-' + 'x'.repeat(120))).toBe(true);
  expect(isPushTokenValid('expo', 'c'.repeat(40) + ':APA91b')).toBe(false);
  expect(isPushTokenValid('fcm', 'short')).toBe(false);
  expect(isPushTokenValid('fcm', 'a b' + 'c'.repeat(40))).toBe(false);
});
it('RegisterDeviceBody rejects unknown transports and extra keys', () => {
  expect(RegisterDeviceBody.safeParse({ platform: 'android', transport: 'apns', token: 't'.repeat(40), permission_state: 'granted' }).success).toBe(false);
  expect(RegisterDeviceBody.safeParse({ platform: 'android', transport: 'fcm', token: 't'.repeat(40), permission_state: 'granted', extra: 1 }).success).toBe(false);
});
it('DeviceRegistered tolerates an unknown state', () => {
  expect(DeviceRegistered.parse({ device_id: 'd', state: 'paused', version: 1 }).state).toBe('paused');
});
```
`packages/api-contract/test/openapi.test.ts`:
```ts
const doc = buildOpenApi(ROUTES);
it('is OpenAPI 3.1 with every manifest route once', () => {
  expect(doc.openapi).toBe('3.1.0');
  const ops = Object.entries(doc.paths).flatMap(([p, item]) => Object.keys(item).map((m) => `${m.toUpperCase()} ${p}`));
  expect(ops.sort()).toEqual(ROUTES.map((r) => `${r.method} ${r.path}`).sort());
});
it('models the headers: bearer on every auth route, x-acting-role only under /branches, idempotency-key only on mutations', () => {
  for (const r of ROUTES) {
    const op = doc.paths[r.path][r.method.toLowerCase()];
    expect(op.security !== undefined, r.operationId).toBe(r.auth === 'bearer');
    const refs = (op.parameters ?? []).map((p) => p.$ref);
    expect(refs.includes('#/components/parameters/XActingRole'), r.operationId).toBe(r.path.startsWith('/branches/'));
    expect(refs.includes('#/components/parameters/IdempotencyKey'), r.operationId).toBe(r.idempotent);
  }
});
it('collapses open enums and leaves response schemas open to new keys', () => {
  const me = doc.components.schemas.Me;
  const language = me.properties.language; expect(language.enum).toEqual(['he', 'en']); expect(language['x-open-enum']).toBeUndefined();
  const admission = doc.components.schemas.MeBranch.properties.admission; expect(admission['x-open-enum']).toBe(true); expect(admission.enum).toContain('admitted');
  for (const name of ['Me', 'MeBranch', 'Problem', 'Notification']) expect(doc.components.schemas[name].additionalProperties, name).not.toBe(false);
});
it('request bodies forbid unknown keys and path params are declared', () => {
  const put = doc.paths['/me/devices/{installation_id}/push-token'].put;
  expect(put.requestBody.content['application/json'].schema.additionalProperties).toBe(false);
  expect(put.parameters.some((p) => p.name === 'installation_id' && p.in === 'path' && p.required)).toBe(true);
});
it('the committed openapi.json is current', () => {
  const committed = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
  expect(committed).toEqual(JSON.parse(JSON.stringify(doc)));
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx vitest run --project domain packages/api-contract/test/devices.test.ts packages/api-contract/test/openapi.test.ts 2>&1 | tail -8`
Expected: FAIL, modules `../src/devices.js` and `../src/openapi/build.js` not found.

- [ ] **Step 3: Implement `devices.ts`, `manifest.ts`, `build.ts`, `generate.ts`, `check.mjs`**

`build.ts`: uses `z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' | 'output', unrepresentable: 'any', reused: 'ref' })` per schema (`io: 'input'` for bodies and queries, `'output'` for responses; zod 4.6.7 emits `type: ['string','null']` for `.nullable()`, `anyOf: [T, {type:'null'}]` for `.nullish()`, `additionalProperties: false` for every `z.object` in output mode), walks the result to (a) collapse `anyOf: [{ type:'string', enum }, { type:'string' }]` into the open-enum form, (a2) delete `additionalProperties: false` from every response (`io: 'output'`) schema, because clients must tolerate new keys (D119), while request schemas keep it, (b) move `$defs` into `components.schemas` under the export name (the manifest lists `{ name, schema }` pairs for components; build derives them from `ROUTES` plus `Problem`, `Ok`-wrapped responses are inlined as `{ type:'object', required:['data'], properties:{ data:{ $ref }, operation_id, request_id } }` and lists as the `OkList` shape with `page`), (c) replace `z.string().regex` of `PHONE_E164` with `pattern` (already native). Headers: `Authorization` via `securitySchemes.bearer` (`http`/`bearer`/`JWT`), `XActingRole` (`in: header`, `required: true`, enum of the five roles), `IdempotencyKey` (`required: true`, `minLength: 16`, `maxLength: 128`), `XRequestId` optional. Query schemas become one parameter per property. The document gets `info.title "Omni pilot API"`, `info.version` from `packages/api-contract/package.json`, `servers: [{ url: '/api/v1' }]`, `x-generated-by: scripts/openapi/generate.ts`.

`scripts/openapi/generate.ts` (run with `npx tsx`): writes `packages/api-contract/openapi.json` with `JSON.stringify(doc, null, 2) + '\n'`. `scripts/openapi/check.mjs`: runs the generator into a temp file with `spawnSync('npx', ['tsx', …])` and exits 1 with a diff hint when the committed file differs (used by the Android gate; the Vitest test covers the TS gate). Root `package.json`: `"openapi:generate": "tsx scripts/openapi/generate.ts"`, `"openapi:check": "node scripts/openapi/check.mjs"` (add `tsx` 4.23.15 to root devDependencies).

`apps/api/src/routes/devices.ts`: delete the local `RegisterBody`, `RevokeBody` and `EXPO_TOKEN`; import `RegisterDeviceBody`, `RevokeDeviceBody`, `isPushTokenValid` from `@omni/api-contract`; the route throws `PUSH_TOKEN_INVALID` when `!isPushTokenValid(body.transport, body.token)`. `client.ts`: the three methods with `write`/`one`/`list` helpers like the existing ones (`registerDevice` → `PUT /me/devices/${installationId}/push-token`, mutating; `revokeDevice` → `POST /me/devices/${id}/revoke`, mutating; `devices` → `GET /me/devices`).

- [ ] **Step 4: Generate the document and run the tests**

Run: `npx -y pnpm@12.4.1 openapi:generate && npx vitest run --project domain packages/api-contract 2>&1 | tail -6`
Expected: PASS, `openapi.json` exists (≈ 17 paths), all contract tests green.

- [ ] **Step 5: Failing API tests for the fcm transport**

In `apps/api/test/devices.test.ts` add:
```ts
it('registers an fcm token under transport fcm and lists it with transport fcm', async () => { /* PUT with transport 'fcm', token 'c'.repeat(40)+':APA91bX' → 200; GET /me/devices → one row with transport 'fcm' */ });
it('rejects an expo-shaped token under transport fcm and an fcm-shaped token under transport expo with PUSH_TOKEN_INVALID', …);
it('rejects transport apns with INVALID_REQUEST', …);
```
Run: `npx vitest run --project api apps/api/test/devices.test.ts 2>&1 | tail -6`
Expected: the three new tests FAIL (400 on the fcm register), the rest PASS.

- [ ] **Step 6: Make them pass, then the full TypeScript gate**

Run: `npx vitest run --project api apps/api/test/devices.test.ts 2>&1 | tail -4 && npx -y pnpm@12.4.1 typecheck 2>&1 | tail -2`
Expected: PASS all, typecheck clean.

- [ ] **Step 7: Commit**

```bash
git add packages/api-contract packages/api-client apps/api/src/routes/devices.ts apps/api/test/devices.test.ts scripts/openapi package.json pnpm-lock.yaml
git -c core.safecrlf=false commit -m "feat(contract): device schemas, foundation route manifest and generated OpenAPI 3.1 document"
```

---

### Task 3: Kotlin models from the OpenAPI document and the hand-written call layer

**Files:**
- Create: `scripts/openapi/kotlin.mjs`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/*.kt` (generated), `apps/android/app/src/main/kotlin/dev/omni/pilot/api/{Json.kt,ApiClient.kt,ApiProblem.kt,ApiNetworkError.kt,IdempotencyKey.kt,Endpoints.kt,ActingRole.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/api/{ModelsTest.kt,ApiClientTest.kt,IdempotencyKeyTest.kt}`
- Modify: `package.json` (`openapi:kotlin`), `scripts/android-gate.sh` (drift check `node scripts/openapi/kotlin.mjs --check`)

**Interfaces:**
- Produces (generated, package `dev.omni.pilot.api.model`): one `@Serializable data class` per `components.schemas` entry with snake_case property names kept as-is (`@SerialName` not needed), optional properties as `val x: T? = null`, nullable-required as `val x: T?`, open enums as `@JvmInline @Serializable value class <Name>(val value: String) { companion object { val ADMITTED = <Name>("admitted"); … } }`, closed request enums (`platform`, `transport`, `permission_state`, `language`, `form_of_address` on requests) as `@Serializable enum class` with `@SerialName`; `OkEnvelope<T>(data: T, operation_id: String? = null, request_id: String? = null)` and `ListEnvelope<T>(data: List<T>, page: Page?, request_id: String? = null)` and `Problem(code: String, message: String? = null, retry_after_seconds: Int? = null, field_errors: List<FieldError> = emptyList(), request_id: String? = null, current_version: Int? = null)` hand-maintained in `Json.kt`, not generated.
- Produces (call layer): `object OmniJson { val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true; encodeDefaults = false } }`; `class ApiClient(baseUrl: String, client: OkHttpClient, tokens: suspend () -> String?, newKey: () -> String = ::newIdempotencyKey, onProblem: (ApiProblem) -> Unit = {}, timeoutMs: Long = 30_000)` with `suspend fun <T> one(method: String, path: String, serializer: KSerializer<T>, body: Any? = null, bodySerializer: KSerializer<Any>? , role: ActingRole? = null, mutation: Mutation? = null, query: Map<String, String> = emptyMap()): T` and `suspend fun <T> list(...): Paged<T>` (`data class Paged<T>(val data: List<T>, val page: Page?)`), `data class Mutation(val idempotencyKey: String)`; `class ApiProblem(status: Int, code: String, retryAfterSeconds: Int?, fieldErrors: List<FieldError>, requestId: String?, currentVersion: Int?) : Exception`; `class ApiNetworkError(message: String) : IOException`; `class ContractDriftError(route: String) : Exception`; `fun newIdempotencyKey(): String` (32 lowercase hex from `SecureRandom` 16 bytes); `enum class ActingRole(val wire: String) { member, trainer, consultant, receptionist, manager }`; `Endpoints.kt` holds one typed extension function per manifest route, returning what the TypeScript client returns for the same route: `suspend fun ApiClient.me(): Me`, `authConfiguration(): AuthConfiguration`, `putSignupProfile(body: SignupProfileBody, m: Mutation): Preferences`, `patchPreferences(body: PreferencesBody, m: Mutation): Preferences` (PATCH `/me/preferences`, as openapi.json and the TypeScript client `patchPreferences`), `signOut(body: SignoutBody, m): Unit`, `startPhoneChallenge(body: PhoneChallengeBody, m): PhoneChallengeIssued`, `verifyPhoneChallenge(id, body: PhoneVerifyBody, m): PhoneVerified`, `openDeskRequest(body: DeskRequestBody, m): DeskRequestOpened`, `withdrawDeskRequest(m): DeskRequestWithdrawn`, `checkAdmission(body: AdmissionCheckBody, m): AdmissionResult`, `registerDevice(installationId, body: RegisterDeviceBody, m): DeviceRegistered`, `devices(): List<Device>`, `revokeDevice(id, body, m): DeviceRevoked`, `notifications(branchId, role, query: InboxQuery): Paged<Notification>`, `notification(branchId, role, id): Notification`, `markNotificationRead(branchId, role, id, m): NotificationRead`, `operation(id): Operation`.
- Consumes: `packages/api-contract/openapi.json` (Task 2), `BuildInfo.apiUrl` (Task 1).

- [ ] **Step 1: Write `scripts/openapi/kotlin.mjs`**

Reads `packages/api-contract/openapi.json`, emits one file per component schema into the model folder (deleting stale `*.kt` there first), maps JSON Schema → Kotlin: `string` → `String` (with `format: date-time` still `String`), `integer` → `Int`, `number` → `Double`, `boolean` → `Boolean`, `array` → `List<T>`, `$ref` → the component name, `object` with `properties` → nested `data class <Parent><Prop>` when inline, `additionalProperties: true` without properties → `JsonObject`, `anyOf`/`oneOf` of objects → `JsonElement` (documented limitation; none in the foundation routes except `MeDeskVerification`, which is emitted as a data class with all union fields optional and a `state` open enum, because its members share `state`), `nullable` via `type: ['x','null']` or `anyOf: [T, {type:'null'}]` → `T?`, open enums → value class, closed enums → enum class. `--check` regenerates into a temp dir and exits 1 on any difference. Add `"openapi:kotlin": "node scripts/openapi/kotlin.mjs"` to root `package.json` and `node scripts/openapi/kotlin.mjs --check` to the Android gate after the unit tests.

- [ ] **Step 2: Generate and write the failing model test**

Run: `npx -y pnpm@12.4.1 openapi:kotlin && ls apps/android/app/src/main/kotlin/dev/omni/pilot/api/model | wc -l`
Expected: ≥ 20 files, among them `Me.kt`, `MeBranch.kt`, `Notification.kt`, `Problem`-free (Problem is hand-written).

`ModelsTest.kt`:
```kotlin
@Test fun `unknown enum value decodes to its string`() {
    val me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("paused"))
    assertEquals("paused", me.branches.single().admission.value)
    assertFalse(me.branches.single().admission == Admission.ADMITTED)
}
@Test fun `unknown keys are ignored and absent optionals are null`() {
    val me = OmniJson.json.decodeFromString(Me.serializer(), """{"account_id":"a","account_version":1,"language":"he","profile_completion_required":false,"phone_verification_required":true,"branches":[],"capabilities":[],"future_field":{"x":1}}""")
    assertNull(me.verified_phone_e164); assertNull(me.desk_verification)
}
@Test fun `a request omits absent optionals and never sends nulls`() {
    val body = RegisterDeviceBody(platform = Platform.android, transport = Transport.fcm, token = "t".repeat(40), permission_state = PermissionState.granted)
    assertEquals("""{"platform":"android","transport":"fcm","token":"${"t".repeat(40)}","permission_state":"granted"}""", OmniJson.json.encodeToString(RegisterDeviceBody.serializer(), body))
}
```
(`MeFixtures` is a test helper object with a minimal valid `Me` JSON string and `withAdmission(value)`.)

- [ ] **Step 3: Run, expect failure**

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.api.ModelsTest' 2>&1 | tail -8`
Expected: FAIL, `Unresolved reference: OmniJson`.

- [ ] **Step 4: Failing call-layer tests (MockWebServer)**

`ApiClientTest.kt`, with `server = mockwebserver3.MockWebServer()` (answers queued as `MockResponse.Builder().code(…).body(…).build()`) and a client with `tokens = { "jwt-1" }`, `newKey = { "k".repeat(32) }`:
```kotlin
@Test fun `sends bearer, acting role and idempotency key with the exact header names`() // POST notifications read → recorded request headers authorization "Bearer jwt-1", x-acting-role "member", idempotency-key 32 chars, content-type application/json, accept application/json
@Test fun `a problem body becomes ApiProblem with code and retry_after_seconds and calls onProblem`() // 429 {"code":"RATE_LIMITED","retry_after_seconds":42} → ApiProblem(status 429, code RATE_LIMITED, retryAfterSeconds 42); onProblem called once
@Test fun `a non-problem failure becomes TEMPORARILY_UNAVAILABLE`() // 502 html → code TEMPORARILY_UNAVAILABLE
@Test fun `a body that is not the schema is ContractDriftError`() // 200 {"data":{"nope":1}} for me() → ContractDriftError (missing required account_id)
@Test fun `a stalled response becomes ApiNetworkError after the timeout`() // timeoutMs = 300, server delays body 2 s → ApiNetworkError within 1 s
@Test fun `no authorization header when there is no token`() // tokens = { null }
@Test fun `list calls return data and page`() // GET notifications → Paged(data=1, page.next_cursor)
```
`IdempotencyKeyTest.kt`: `keys are 32 lowercase hex and distinct` (1000 keys, regex `^[0-9a-f]{32}$`, all distinct).

- [ ] **Step 5: Implement `Json.kt`, `ApiClient.kt`, `ApiProblem.kt`, `ApiNetworkError.kt`, `IdempotencyKey.kt`, `ActingRole.kt`, `Endpoints.kt`**

`ApiClient.call` builds `Request` with `baseUrl.trimEnd('/') + "/api/v1" + path + query`, runs it with `client.newBuilder().callTimeout(timeoutMs, MILLISECONDS).build()` inside `withContext(Dispatchers.IO)` and `suspendCancellableCoroutine` (enqueue, cancel on coroutine cancellation), maps `IOException` → `ApiNetworkError("Timeout|Network failure on $route")` (no request details), reads the body as text; for `!isSuccessful` tries `Problem` (lenient) and throws `ApiProblem` after `onProblem` (exceptions from the hook swallowed), else `TEMPORARILY_UNAVAILABLE`; for success decodes `OkEnvelope<T>`/`ListEnvelope<T>` and wraps `SerializationException`/`IllegalArgumentException` in `ContractDriftError(route)`. `Endpoints.kt` maps the manifest routes one-to-one (path templates with `installation_id`, `id`, `branch_id`, `challenge_id` filled by the function arguments; `role` passed only for `/branches/` routes).

- [ ] **Step 6: Run the api tests**

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.api.*' 2>&1 | tail -6`
Expected: PASS, 11 tests.

- [ ] **Step 7: Commit**

```bash
git add scripts/openapi/kotlin.mjs package.json scripts/android-gate.sh apps/android
git -c core.safecrlf=false commit -m "feat(android): generated Kotlin models and the OkHttp call layer"
```

---

### Task 4: Strings generator and the Kotlin lookup

**Files:**
- Create: `packages/strings/scripts/generate-kotlin.ts`, `packages/strings/test/generated-kotlin.test.ts`, `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (generated), `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/{Strings.kt,StringContext.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/strings/StringsTest.kt`
- Modify: `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts` (new keys below), `packages/strings/test/strings.test.ts` (no change needed unless a check fails), `package.json` (`strings:kotlin`), `scripts/android-gate.sh` (drift check `npx tsx packages/strings/scripts/generate-kotlin.ts --check`)

**Interfaces:**
- Produces (generated): `object K { const val SIGN_IN_TITLE = "signIn.title"; … }` (every UI key, name = key upper-snake with `.` → `_`), `internal object CatalogEn { val entries: Map<String, String> }`, `internal object CatalogHe { val entries: Map<String, HeEntry> }` where `sealed interface HeEntry { data class Plain(val text: String); data class Forms(val masculine: String, val feminine: String, val slash: String) }`, `internal object ErrorsEn`, `internal object ErrorsHe` keyed by error code, `val ISOLATED_ARGS = setOf("phone", "email", "code")`.
- Produces (hand-written): `enum class Lang(val wire: String) { he, en }`; `enum class Form { masculine, feminine, slash }`; `fun formFor(formOfAddress: String?): Form` (`masculine`/`feminine` pass through, anything else `slash`); `data class StringContext(val lang: Lang, val form: Form)`; `object Strings { fun t(key: String, ctx: StringContext, args: Map<String, Any> = emptyMap()): String; fun tAbout(subjectForm: Form, key, ctx, args): String; fun errorMessage(code: String, ctx: StringContext): String? ; var strictArgs: Boolean = BuildInfo.debug }`; `val LocalStrings: ProvidableCompositionLocal<StringContext>` and `@Composable fun str(key: String, vararg args: Pair<String, Any>): String`.
- Consumes: `packages/strings` catalogs and `errors.ts`; `BuildInfo.debug` (Task 1).

- [ ] **Step 1: Add the new keys to both catalogs**

In `catalog.en.ts` / `catalog.he.ts` (Hebrew forms where the sentence addresses the reader):
- `resetPassword.title`: "Choose a new password" / "בחירת סיסמה חדשה"
- `resetPassword.field`: "New password" / "סיסמה חדשה"
- `resetPassword.submit`: "Save password" / "שמירת הסיסמה"
- `resetPassword.done`: "Your password was changed." / "הסיסמה שונתה."
- `resetPassword.linkInvalid`: "This link is no longer valid. Request a new one from the sign-in screen." / g('הקישור כבר אינו תקף. בקש קישור חדש ממסך הכניסה.', 'הקישור כבר אינו תקף. בקשי קישור חדש ממסך הכניסה.', 'הקישור כבר אינו תקף. בקש/י קישור חדש ממסך הכניסה.')
- `signIn.confirmed`: "Your email is confirmed." / "כתובת האימייל אומתה."
- `tabs.comingSoon`: "This screen arrives in a later update." / "המסך הזה יגיע בעדכון הבא."
- `inbox.notificationsOff`: "Notifications are off for this app. Turn them on in the phone's settings to get reminders; the inbox still shows everything." / "ההתראות של האפליקציה כבויות. אפשר להפעיל אותן בהגדרות הטלפון כדי לקבל תזכורות; תיבת ההודעות מציגה הכול בכל מקרה."

Run: `npx vitest run --project domain packages/strings 2>&1 | tail -4`
Expected: PASS (parity tests still green).

- [ ] **Step 2: Failing generator drift test**

`packages/strings/test/generated-kotlin.test.ts`:
```ts
import { renderKotlin } from '../scripts/generate-kotlin.js';
it('the committed Generated.kt is current', () => {
  const committed = readFileSync(new URL('../../../apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt', import.meta.url), 'utf8');
  expect(committed).toBe(renderKotlin());
});
it('every key has a constant and every gendered entry has three forms', () => {
  const out = renderKotlin();
  for (const key of Object.keys(en)) expect(out).toContain(`"${key}"`);
  expect((out.match(/HeEntry\.Forms\(/g) ?? []).length).toBe(Object.values(he).filter((v) => typeof v !== 'string').length + Object.values(heErrors).filter((v) => typeof v !== 'string').length);
});
it('escapes Kotlin string specials', () => {
  expect(renderKotlin()).not.toMatch(/[^\\]"\$\{/); // no raw ${ inside a Kotlin string
});
```
Run: `npx vitest run --project domain packages/strings/test/generated-kotlin.test.ts 2>&1 | tail -4`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `generate-kotlin.ts`**

Exports `renderKotlin(): string` (imports `en`, `he`, `enErrors`, `heErrors` from `../src/*`; escapes `\`, `"`, `$` and control characters; writes `K`, `CatalogEn`, `CatalogHe`, `ErrorsEn`, `ErrorsHe`, `ISOLATED_ARGS`, first line `// Generated by packages/strings/scripts/generate-kotlin.ts; do not edit.`). When run as a script (`npx tsx packages/strings/scripts/generate-kotlin.ts`) it writes the file; with `--check` it compares and exits 1 on drift. Root `package.json`: `"strings:kotlin": "tsx packages/strings/scripts/generate-kotlin.ts"`. The Android gate runs the `--check` form.

Run: `npx -y pnpm@12.4.1 strings:kotlin && npx vitest run --project domain packages/strings 2>&1 | tail -4`
Expected: PASS, `Generated.kt` written.

- [ ] **Step 4: Failing Kotlin tests**

`StringsTest.kt` (`Strings.strictArgs = true` in `@Before`), ten tests, each asserting against the literal text of the catalog entry it reads (copy the expected strings from `catalog.en.ts` / `catalog.he.ts`, do not compute them from `CatalogEn`):
- `picks the English text`: `Strings.t(K.SIGN_IN_TITLE, StringContext(Lang.en, Form.slash))` equals the English `signIn.title`;
- `picks the Hebrew form`: `resetPassword.linkInvalid` under `masculine`, `feminine` and `slash` equals the three Hebrew texts of Step 1;
- `formFor maps the account value`: `formFor(null) == Form.slash`, `formFor("prefer_not_to_say") == Form.slash`, `formFor("feminine") == Form.feminine`, `formFor("masculine") == Form.masculine`;
- `isolates phone email and code`: `Strings.t(K.PHONE_CODE_SENT_TO, he ctx, mapOf("phone" to "+972500009999"))` contains `"⁦+972500009999⁩"`;
- `does not isolate other args`: `common.tryAgainIn` with `seconds` contains the bare number;
- `a missing arg throws when strict`: `assertThrows(IllegalStateException::class.java) { … }`;
- `a missing arg renders the placeholder when not strict`: `strictArgs = false` → result contains `{phone}`;
- `errorMessage returns null for an unknown code`;
- `errorMessage picks the Hebrew form`: `CHALLENGE_INVALID` under `feminine` equals the feminine text in `errors.ts`;
- `tAbout uses the subject form`: `Strings.tAbout(Form.feminine, K.RESET_PASSWORD_LINK_INVALID, StringContext(Lang.he, Form.masculine))` equals the feminine text.

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.strings.*' 2>&1 | tail -6`
Expected: FAIL, `Unresolved reference: Strings`.

- [ ] **Step 5: Implement `Strings.kt`, `StringContext.kt`**

`Strings.t` = pick (`he` → `HeEntry.Forms` by `ctx.form` or `Plain.text`; `en` → `CatalogEn`) then fill `\{(\w+)\}` with the arg, isolating `ISOLATED_ARGS` with `⁦…⁩`; missing arg → `error("Missing string argument \"$name\"")` when `strictArgs`, else `{name}`. `tAbout(subjectForm, …)` = `t(key, ctx.copy(form = subjectForm), args)` for Hebrew, same as `t` for English. `errorMessage` returns null when the code has no entry. Unknown key → `error("Unknown string key $key")` when strict, else the key itself. Compose helpers: `LocalStrings` default `StringContext(Lang.he, Form.slash)`; `@Composable fun str(key, vararg args)`.

Run: same command. Expected: PASS, 10 tests.

- [ ] **Step 6: Commit**

```bash
git add packages/strings package.json scripts/android-gate.sh apps/android
git -c core.safecrlf=false commit -m "feat(strings): Kotlin lookup generated from the catalogs; Android Strings.t with forms and isolates"
```

---

### Task 5: Session, auth repository, Keystore storage, deep links and Google sign-in

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/auth/{SupabaseFactory.kt,AuthGateway.kt,SupabaseAuthGateway.kt,SessionStore.kt,SecretBox.kt,KeystoreSecretBox.kt,AuthRepository.kt,SessionEnd.kt,RecoveryLink.kt,GoogleSignIn.kt,IdempotentCall.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/auth/{AuthRepositoryTest.kt,SessionStoreTest.kt,RecoveryLinkTest.kt,IdempotentCallTest.kt,SessionEndTest.kt,FakeAuthGateway.kt,FakeSecretBox.kt}`
- Modify: `apps/android/app/build.gradle.kts` (supabase-kt `auth-kt`, Ktor OkHttp engine, credentials, credentials-play-services-auth, googleid), `AndroidManifest.xml` (intent filter `omnipilot://reset-password` and `omnipilot://confirm` on `MainActivity`, `android:launchMode="singleTask"`), `AppGraph.kt` (wires `AuthRepository`, `ApiClient` with `tokens = authRepository::accessToken`), `supabase/config.toml:164` (`additional_redirect_urls = ["https://127.0.0.1:3000", "omnipilot://reset-password", "omnipilot://confirm"]`)

**Interfaces:**
- Produces: `interface AuthGateway { val sessionStatus: Flow<SessionStatus>; suspend fun signInWithPassword(email, password); suspend fun signUp(email, password, redirectTo: String): SignUpOutcome (ConfirmEmail | SignedIn); suspend fun resetPassword(email, redirectTo); suspend fun signInWithGoogleIdToken(idToken: String, nonce: String); suspend fun importSession(access: String, refresh: String); suspend fun refreshSession(); suspend fun updatePassword(new: String); suspend fun signOutLocal(); suspend fun currentAccessToken(): String?; suspend fun handleDeepLink(uri: Uri): Boolean }` (sealed `SessionStatus { Authenticated(userId, fromDeepLink: Boolean), NotAuthenticated, Initializing, RefreshFailure }`); `class AuthRepository(gateway, api: ApiClient, store: SessionStore, installationId: suspend () -> String, scope: CoroutineScope) { val session: StateFlow<SessionStatus>; suspend fun accessToken(): String?; suspend fun signIn(email, password): Result<Unit>; suspend fun signUp(...): Result<SignUpOutcome>; suspend fun resetPassword(email): Result<Unit>; suspend fun adoptVerified(session: SessionTokens?); suspend fun setNewPassword(p: String): Result<Unit>; suspend fun signOut(); fun onProblem(p: ApiProblem) }`; `fun endsSession(code: String): Boolean` (`UNAUTHENTICATED`, `SESSION_REVOKED`); `interface SecretBox { fun seal(plain: ByteArray): ByteArray; fun open(sealed: ByteArray): ByteArray }`; `class KeystoreSecretBox(alias = "omni.session.v1")` (AES/GCM/NoPadding key in AndroidKeyStore, 12-byte random IV prefixed); `class SessionStore(prefs: SharedPreferences, box: SecretBox) : io.github.jan.supabase.auth.SessionManager` (`saveSession(UserSession)`, `loadSession(): UserSession` which throws `NoSessionFoundException` when nothing is stored or the blob cannot be opened, `deleteSession()`), sealing the `UserSession` JSON (`accessToken`, `refreshToken`, `expiresIn`, `tokenType`, `expiresAt`, `type`; `user` left out); the PKCE code verifier stays in supabase-kt's default `CodeVerifierCache` (five-minute lifetime, no secret of lasting value); `object RecoveryLink { fun parse(uri: Uri): RecoveryLink? }` → `data class RecoveryLink(val kind: Kind /* recovery | signup */, val accessToken: String?, val refreshToken: String?, val code: String?, val error: String?)`; `class IdempotentCall(newKey: () -> String = ::newIdempotencyKey) { suspend fun <T> run(signature: String, block: suspend (key: String) -> T): T }` (reuses the key for the same signature only after `ApiNetworkError`, `ApiProblem.status >= 500` or code `OPERATION_IN_PROGRESS`; a success, any other 4xx, `CODE_UNAVAILABLE` or a changed signature mints a new key); `class GoogleSignIn(activity: Activity, webClientId: String) { suspend fun idToken(): GoogleIdResult }` (Credential Manager `GetGoogleIdOption` with `setFilterByAuthorizedAccounts(false)`, raw nonce = 32 random bytes hex, hashed nonce SHA-256 passed to Google, returns token + raw nonce).
- Consumes: `ApiClient`, `Endpoints.signOut`, `newIdempotencyKey` (Task 3), `BuildInfo` (Task 1).

- [ ] **Step 1: Failing unit tests**

`SessionStoreTest.kt` (Robolectric `SharedPreferences`, `FakeSecretBox` = XOR with a fixed byte): `saves loads and deletes a sealed session`, `a store whose box cannot open the blob loads null` (corrupt the stored string).
`RecoveryLinkTest.kt`: `parses the implicit fragment form` (`omnipilot://reset-password#access_token=a&refresh_token=r&type=recovery` → recovery, tokens), `parses the pkce code form` (`omnipilot://reset-password?code=xyz`), `an error fragment yields error` (`#error=access_denied&error_code=otp_expired` → `error = "otp_expired"`), `a foreign host is not a link` (`omnipilot://other` → null).
`IdempotentCallTest.kt`: `reuses the key after a network error`, `reuses after a 5xx and OPERATION_IN_PROGRESS`, `mints a new key after success, after a 4xx and after CODE_UNAVAILABLE`, `a different signature gets a different key`.
`SessionEndTest.kt`: `UNAUTHENTICATED and SESSION_REVOKED end the session, others do not`.
`AuthRepositoryTest.kt` (FakeAuthGateway, fake `ApiClient` over MockWebServer): `sign-in success flips the session to Authenticated`, `signOut posts installation_id then signs out locally and clears the stored role` (recorded body `{"installation_id":"<uuid>"}`), `a failing signout call still signs out locally`, `adoptVerified with tokens imports them and without tokens refreshes`, `an invalid recovery link leaves the session signed out` (gateway `handleDeepLink` returns false for `#error=otp_expired` → `session` stays `NotAuthenticated` and `lastLinkError == "otp_expired"`), `onProblem with SESSION_REVOKED signs out once even when called twice`.

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.auth.*' 2>&1 | tail -6`
Expected: FAIL, unresolved references.

- [ ] **Step 2: Implement the auth files**

`SupabaseFactory.createSupabase(info: BuildInfo, sessionManager: SessionManager)`: `createSupabaseClient(info.supabaseUrl, info.supabasePublishableKey) { install(Auth) { this.sessionManager = sessionManager; flowType = FlowType.PKCE; scheme = "omnipilot"; host = "reset-password"; alwaysAutoRefresh = true; autoLoadFromStorage = true }; httpEngine = OkHttp.create() }` (supabase-kt 3.8.0 `AuthConfig` fields, checked in source). `SupabaseAuthGateway` adapts supabase-kt 3.8.0: `auth.signInWith(Email) { email = …; password = … }`, `signUpWith(Email, redirectUrl = "omnipilot://confirm") { email; password }` (returns `UserInfo?`: non-null means a confirmation mail was sent, null means signed in), `resetPasswordForEmail(email, redirectUrl = "omnipilot://reset-password")`, `signInWith(IDToken) { provider = Google; idToken = …; nonce = rawNonce }`, `importAuthToken(accessToken, refreshToken)`, `refreshCurrentSession()`, `updateUser { password = … }`, `signOut(SignOutScope.LOCAL)`, `currentAccessTokenOrNull()`, `sessionStatus: StateFlow<SessionStatus>` (`Initializing`, `NotAuthenticated`, `RefreshFailure`, `Authenticated(session, source)`). Deep links: supabase-kt's `handleDeeplinks(intent)` serves one host only and `SessionSource` has no recovery value, so the gateway parses the intent itself with `RecoveryLink.parse` and then calls `exchangeCodeForSession(code)` (PKCE) or `importAuthToken(access, refresh)` (fragment form); a link with host `reset-password` sets `recoveryPending = true` in `AuthRepository` before the exchange, and `AppRoot` shows `NewPasswordScreen` while it is set (cleared after `setNewPassword` succeeds or the user signs out). A link with host `confirm` exchanges and continues the gate; `signIn.confirmed` is shown once as a banner. `AuthRepository.signOut`: single-flight (`Mutex` + `signingOut` flag), `runCatching { api.signOut(SignoutBody(installation_id = installationId()), Mutation(newKey())) }`, then `gateway.signOutLocal()`, then `store.deleteSession()` as the fallback, then `onSignedOut` callbacks (Task 7 clears the acting role, Task 9 clears push state). `KeystoreSecretBox` generates the key with `KeyGenParameterSpec` (`PURPOSE_ENCRYPT or PURPOSE_DECRYPT`, `BLOCK_MODE_GCM`, `ENCRYPTION_PADDING_NONE`, 256 bits). `GoogleSignIn` uses `CredentialManager.create(activity).getCredential(activity, GetCredentialRequest(listOf(GetGoogleIdOption.Builder().setServerClientId(webClientId).setFilterByAuthorizedAccounts(false).setNonce(hashedNonce).build())))` and `GoogleIdTokenCredential.createFrom(credential.data).idToken`; `NoCredentialException` → `GoogleIdResult.Cancelled`.

Run: same command. Expected: PASS, 19 tests.

- [ ] **Step 3: Manifest and local Supabase redirect list**

Add to `MainActivity`: `android:launchMode="singleTask"` and
```xml
<intent-filter><action android:name="android.intent.action.VIEW"/><category android:name="android.intent.category.DEFAULT"/><category android:name="android.intent.category.BROWSABLE"/><data android:scheme="omnipilot" android:host="reset-password"/><data android:scheme="omnipilot" android:host="confirm"/></intent-filter>
```
`MainActivity.onNewIntent` and `onCreate` hand `intent.data` to `graph.authRepository.handleLink(uri)`. Edit `supabase/config.toml:164` as in Files.

Run: `cd apps/android && ./gradlew --no-daemon -q assembleDebug 2>&1 | tail -3 && cd ../.. && npx supabase stop >/dev/null 2>&1; npx supabase start 2>&1 | tail -2`
Expected: `BUILD SUCCESSFUL`; Supabase restarts with the new config (the api/db tests in the TS gate still pass: run `npx vitest run --project api apps/api/test/auth*.test.ts 2>&1 | tail -3` → PASS).

- [ ] **Step 4: Commit**

```bash
git add apps/android supabase/config.toml
git -c core.safecrlf=false commit -m "feat(android): Supabase session with Keystore-sealed storage, deep links, Google sign-in and idempotent calls"
```

---

### Task 6: Gate and the onboarding screens

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/gate/{Gate.kt,GateViewModel.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/{Phone.kt,SignInScreen.kt,SignInViewModel.kt,NewPasswordScreen.kt,PhoneScreen.kt,PhoneViewModel.kt,DeskPendingScreen.kt,FormOfAddressScreen.kt,PendingScreen.kt,ErrorText.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/{Button.kt,TextField.kt,CodeField.kt,Banner.kt,Screen.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/gate/GateTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/{PhoneTest.kt,PhoneViewModelTest.kt,SignInScreenTest.kt,PhoneScreenTest.kt,FormOfAddressScreenTest.kt,PendingScreenTest.kt,DeskPendingScreenTest.kt,ErrorTextTest.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/testing/{FakeApi.kt,ComposeHelpers.kt}`

**Interfaces:**
- Produces: `sealed interface GateInput { object NoSession; data class Loaded(me: Me, pilotBranchId: String); object MeFailed }`; `enum class GateRoute { SignIn, DeskPending, Phone, FormOfAddress, Pending, Home, Retry }`; `fun nextRoute(input: GateInput): GateRoute` (order as `apps/mobile/src/gate.ts`: no session → SignIn; `phone_verification_required` → DeskPending when `desk_verification?.state == "open"` else Phone; `profile_completion_required` → FormOfAddress; no `member` and no known staff role at the pilot branch → Pending; else Home; `MeFailed` → Retry); `fun rolesAt(me, branchId): List<ActingRole>` and `fun defaultRole(roles)` (port of `packages/client-core/src/roles.ts`; an admission other than `"admitted"` gives no member role); `fun normalizePhone(raw: String): String?` (port of `phone.ts`: strip spaces/dashes/parentheses; `0X…` → `+972X…`; `+9720…` → `+972…`; keep other `+`; must match `^\+[1-9]\d{7,14}$`); `class GateViewModel(auth, api, pilotBranchId)` exposing `StateFlow<GateState>` (`route`, `me`) with `refreshMe()`; `class PhoneViewModel(api, auth, calls: IdempotentCall, clock)` with `state: StateFlow<PhoneState>` (`step: Enter|Code`, `phone`, `challengeId`, `countdownSeconds`, `error`, `busy`), `send(raw)`, `resend()`, `verify(code)`, `deskInstead()`, `changeNumber()`; `fun errorText(e: Throwable, ctx: StringContext): String` (port of `useErrorText`: `ApiProblem` → `Strings.errorMessage(code)` or `common.unexpectedError`; `ApiNetworkError` → `common.networkError`; auth exceptions → `AUTH_FLOW_FAILED`).
- Consumes: `AuthRepository`, `IdempotentCall`, `RecoveryLink` (Task 5), `Endpoints` (Task 3), `Strings`/`K` (Task 4), `OmniTheme`, `Tokens` (Task 1).

- [ ] **Step 1: Failing pure-function tests**

`GateTest.kt` ports every case of `apps/mobile/test/gate.test.ts` (no session → SignIn; phone required with open desk → DeskPending; phone required without → Phone; profile required → FormOfAddress; admitted member → Home; staff role only → Home; nothing at the pilot branch → Pending; a different branch admitted → Pending) and adds `gate: unknown admission value sends to pending` (`admission = "paused"`, no staff roles) and `MeFailed → Retry`.
`PhoneTest.kt`: the four pairs from `apps/mobile/test`: `0500009999`, `050-000 9999`, `+972 50-000-9999`, `+9720500009999` → `+972500009999`; `12345` → null; `+1 (415) 555-2671` → `+14155552671`.
`ErrorTextTest.kt`: `RATE_LIMITED` → Hebrew error copy; network → `common.networkError`; unknown code → `common.unexpectedError`.

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.gate.*' --tests 'dev.omni.pilot.onboarding.PhoneTest' --tests 'dev.omni.pilot.onboarding.ErrorTextTest' 2>&1 | tail -6`
Expected: FAIL, unresolved.

- [ ] **Step 2: Implement `Gate.kt`, `Phone.kt`, `ErrorText.kt`; run; expect PASS (17 tests)**

- [ ] **Step 3: Failing view-model and screen tests**

`PhoneViewModelTest.kt` (FakeApi: a programmable `Endpoints` double over MockWebServer with queued answers; `TestScope` clock):
- `send issues a challenge and starts the countdown from resend_after` (`resend_after` 90 s ahead → countdown 90; invalid or > 600 → 60),
- `a failed issue keeps the key and does not start the countdown` (first answer: socket timeout → `ApiNetworkError`; state `error = common.networkError`, `countdownSeconds == 0`; second `send` reuses the same `idempotency-key` header),
- `RATE_LIMITED starts a countdown from retry_after_seconds or 60`,
- `desk instead is offered only while the countdown is not running`,
- `verify adopts the returned session, runs the admission check and refreshes me` (recorded calls in order: verify, admission-checks, me),
- `CHALLENGE_INVALID shows the error and keeps the code step`,
- `PHONE_INVALID is shown as the phone error, INVALID_REQUEST as the generic one`.

Screen tests with `createComposeRule()` + Robolectric, Hebrew context by default:
- `SignInScreenTest`: `sign in mode shows email, password, submit, forgot password and sign-up switch`, `the Google button appears only when the server lists google and the build has a client id`, `sign-up mode submits a sign-up and shows checkEmail on ConfirmEmail`, `forgot password with an empty email shows enterEmail`.
- `PhoneScreenTest`: `the phone field is LTR and the code field accepts six digits only`, `the resend button is disabled while the countdown runs and shows tryAgainIn`.
- `FormOfAddressScreenTest`: `three choices; choosing feminine PUTs form_of_address feminine with expected_version from me` (recorded body), `VERSION_CONFLICT re-reads me and resends with the fresh account_version`.
- `PendingScreenTest`: `check again posts an admission check then reads me`, `the WhatsApp button shows only for an https branch_whatsapp_url` (an `http://` or missing url hides it).
- `DeskPendingScreenTest`: `open shows the reference and the withdraw button; declined and expired show their texts and the use-code button`.
- `NewPasswordScreen` is covered in `SignInScreenTest`: `a recovery link opens the new-password screen; saving calls updatePassword and shows done`, `an invalid link shows linkInvalid`.

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.onboarding.*' 2>&1 | tail -6`
Expected: FAIL, unresolved.

- [ ] **Step 4: Implement the view models, screens and `ui` primitives**

`ui/Button.kt` (`OmniButton(text, onClick, variant = Primary|Secondary|Quiet, busy, enabled, modifier)` 48 dp high, primary = accent fill with onAccent text), `ui/TextField.kt` (`OmniTextField(value, onValueChange, label, keyboard, ltr: Boolean = false)` where `ltr` forces `LocalLayoutDirection = Ltr` and `textDirection = TextDirection.Ltr`), `ui/CodeField.kt` (six boxes, digits only, `onComplete`), `ui/Banner.kt` (`tone = Info|Danger|Success`), `ui/Screen.kt` (`Screen(title, content)` with safe-area padding and a scrolling column). Screens are stateless composables fed by their view models; the sign-in screen's Google button runs `GoogleSignIn.idToken()` then `auth.signInWithGoogle(idToken, nonce)`; the countdown ticks on `delay(1000)` from the view model with an injectable `clock: () -> Long`.

Run: same command. Expected: PASS, 24 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/android
git -c core.safecrlf=false commit -m "feat(android): gate, sign-in, new password, phone code, desk pending, form of address and pending screens"
```

---

### Task 7: App shell: navigation, five tabs, Account, theme and language with live RTL

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/{AppRoot.kt,Tabs.kt,PlaceholderScreen.kt,Prefs.kt,LocaleState.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/account/{AccountScreen.kt,AccountViewModel.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/shell/{AppRootTest.kt,LocaleStateTest.kt,PrefsTest.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/account/AccountScreenTest.kt`
- Modify: `MainActivity.kt` (`setContent { AppRoot(graph) }`), `AppGraph.kt` (Prefs, LocaleState, GateViewModel factory), `strings`: none.

**Interfaces:**
- Produces: `class Prefs(dataStore: DataStore<Preferences>)` with `themePreference: Flow<ThemePreference>`, `setTheme`, `actingRole: Flow<ActingRole?>`, `setActingRole`, `clearActingRole()` (called from `AuthRepository.onSignedOut`), keys `"theme-preference"`, `"acting-role"`; `data class LocaleState(lang: Lang, form: Form, direction: LayoutDirection)`; `fun directionLang(me: Me?, deviceLang: String): Lang` (signed in → `me.language`; signed out → `he` when the device language is `he`/`iw`, else `en`); `@Composable fun AppRoot(graph)` = `OmniTheme(prefs.theme, locale.direction) { CompositionLocalProvider(LocalStrings provides StringContext(lang, formFor(me?.form_of_address))) { NavHost(...) } }` whose start destination follows `GateViewModel.route`: `Retry` shows a banner with `common.retry`; `Home` shows `Tabs`; `enum class Tab(val key: String, val titleKey: String) { Home("home", K.TABS_HOME), Appointments(…), Branch(…), Inbox(…), Account(…) }`; `Tabs` is a `Scaffold` with `NavigationBar` (five items, 44 dp+ targets, icons from `Icons.Outlined`) and an inner `NavHost` with `saveState/restoreState` per tab; `PlaceholderScreen(titleKey)` shows the title and `tabs.comingSoon`; `AccountViewModel(api, auth, prefs, gate)` with `setLanguage(Lang)` (PATCH `/me/preferences` via `api.patchPreferences`, body `{language, expected_version}`, through `IdempotentCall`, on `VERSION_CONFLICT` re-read `me` and resend once), `setForm(Form choice)`, `setTheme`, `setRole`, `signOut()`.
- Consumes: Tasks 1, 3–6; `rolesAt`/`defaultRole` (Task 6).

- [ ] **Step 1: Failing tests**

`LocaleStateTest`: `signed out follows the device: he and iw → he, else en`, `signed in follows the account language even on an English device`, `Hebrew gives Rtl and English Ltr`.
`PrefsTest` (Robolectric, in-memory DataStore): `theme defaults to system and round-trips`, `acting role clears on clearActingRole`.
`AppRootTest` (Robolectric compose): `with no session the sign-in screen shows` (fake auth NotAuthenticated), `with a home route the five tabs show in order with their Hebrew titles`, `switching the language to English flips the layout direction without recreating` (after `setLanguage(en)` the root node's layout direction is Ltr and `tabs.home` text is English).
`AccountScreenTest`: `shows the verified phone LTR, the theme chips, the language chips, the form chips and sign out`, `the role chips show only when the account holds more than one role at the pilot branch`, `sign out calls AuthRepository.signOut`.

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.shell.*' --tests 'dev.omni.pilot.account.*' 2>&1 | tail -6`
Expected: FAIL, unresolved.

- [ ] **Step 2: Implement; run; expect PASS (11 tests)**

Note for `AccountScreen`: layout mirrors `apps/mobile/src/app/(tabs)/account.tsx` (title, `account.phone` with the phone in an LTR `bdi`-like span, `account.theme.label` + three chips, `account.language.label` + two chips, `account.form.label` + three chips, `account.roles.label` + chips when > 1 role, `account.signOut` secondary button). Chips are `FilterChip`s at least 44 dp tall.

- [ ] **Step 3: Install on the emulator and check by hand**

Run: `bash scripts/android-gate.sh 2>&1 | tail -4 && cd apps/android && ./gradlew --no-daemon -q installDebug && "$LOCALAPPDATA/Android/Sdk/platform-tools/adb" shell am start -n dev.omni.pilot.dev/dev.omni.pilot.MainActivity`
Expected: gate green; the emulator shows the Hebrew sign-in screen, RTL. (Emulator `omni_pixel` must be running: `"$LOCALAPPDATA/Android/Sdk/emulator/emulator" -avd omni_pixel -dns-server 8.8.8.8,1.1.1.1 -no-snapshot-load` in the background.)

- [ ] **Step 4: Commit**

```bash
git add apps/android
git -c core.safecrlf=false commit -m "feat(android): app root, five tabs, Account with theme, language, form, role and sign-out"
```

---

### Task 8: Server: FCM HTTP v1 transport, per-transport routing and Expo-only receipts

**Files:**
- Create: `apps/api/src/notify/fcm.ts`, `apps/api/src/notify/router.ts`, `apps/api/test/notify-fcm.test.ts`
- Modify: `apps/api/src/notify/expo.ts:4-10` (`PushMessage.transport`), `apps/api/src/worker/push.ts:51-92, 226-268, 459-477` (select `d.transport`, carry it on the message, receipts Expo only), `apps/api/src/worker/main.ts:145-147` (build the router), `apps/api/test/worker-push.test.ts` (routing + receipts cases), `deploy/worker/worker.env.example`, `docs/pilot/WORKER_HOME_HOST.md:147-153` (two new rows)

**Interfaces:**
- Produces: `type PushTransportKind = 'expo' | 'fcm'`; `PushMessage` gains `transport: PushTransportKind`; `class FcmPushTransport implements PushTransport { constructor(fetchFn = fetch, opts: { projectId: string; serviceAccount: { client_email: string; private_key: string; token_uri?: string }; timeoutMs?: number; now?: () => number }) }` — `send` posts one request per message to `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send` with `{ message: { token, data: { ...msg.data, title: msg.title, body: msg.body }, android: { priority: 'HIGH', ttl: '86400s' } } }` (data-only, every value a string) and a cached OAuth2 bearer token (JWT `RS256` signed with `node:crypto` `createSign('RSA-SHA256')`, claims `iss = client_email`, `scope = https://www.googleapis.com/auth/firebase.messaging`, `aud = token_uri ?? https://oauth2.googleapis.com/token`, `exp = iat + 3600`, exchanged with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, refreshed 60 s before expiry); ticket mapping: 2xx → `{ status: 'ok', id: body.name }`; 404 with `error.details[].errorCode === 'UNREGISTERED'` or 403 `SENDER_ID_MISMATCH` → `{ status: 'error', code: 'DeviceNotRegistered' }`; any other status → `{ status: 'error', code: body.error?.status matching /^[A-Z_]{1,64}$/ ?? 'fcm_' + status }`; a thrown fetch/timeout → the request rejects (the dispatcher records `transport_error`); `receipts()` returns `{}`. `class RoutingPushTransport implements PushTransport { constructor(routes: { expo: PushTransport; fcm?: PushTransport }) }` — `send` groups by `transport`, calls each once, returns tickets in input order, a missing `fcm` transport yields `{ status: 'error', code: 'transport_unconfigured' }` tickets; `receipts` delegates to `expo` only. `parseFcmEnv(source): { projectId, serviceAccount } | null` (`FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON_B64` base64 of the service-account JSON; both empty → null; one set → throws).
- Consumes: `PushTransport`, `PushTicket` (`apps/api/src/notify/expo.ts`).

- [ ] **Step 1: Failing transport tests** (`apps/api/test/notify-fcm.test.ts`, fake fetch)

- `exchanges a signed service-account JWT for an access token once and reuses it until it nears expiry` (the first call POSTs `oauth2.googleapis.com/token` with a three-part JWT whose header is `{"alg":"RS256","typ":"JWT"}` and whose payload has the scope above; a second `send` within the hour does not POST the token endpoint again; a clock 59 minutes later does),
- `posts one data-only message per token with HIGH priority and a one-day ttl` (`message.token`, `message.data` = the four fields plus `title`, `body`, no `message.notification`, `android.priority === 'HIGH'`, `android.ttl === '86400s'`),
- `maps a 404 UNREGISTERED to DeviceNotRegistered and a 403 SENDER_ID_MISMATCH too`,
- `maps a 429 QUOTA_EXCEEDED to a retryable code and keeps the token out of the error`,
- `aborts a request that does not answer within the timeout`,
- `receipts returns an empty map`.
Routing tests in the same file: `routes expo and fcm messages to their transports and returns tickets in input order`, `an fcm message with no fcm transport gets transport_unconfigured`, `receipts go to expo only`.

Run: `npx vitest run --project api apps/api/test/notify-fcm.test.ts 2>&1 | tail -5` — Expected: FAIL, module not found. (Use a generated 2048-bit RSA test key with `generateKeyPairSync` inside the test; never a committed key.)

- [ ] **Step 2: Implement `fcm.ts`, `router.ts`; run; expect PASS (9 tests)**

- [ ] **Step 3: Failing worker tests** (`apps/api/test/worker-push.test.ts`)

- `an fcm device's push carries transport fcm and an expo device's carries expo` (two devices, one per transport, `FakeTransport.sent[*].transport`),
- `an fcm DeviceNotRegistered ticket invalidates the device like Expo's`,
- `receipts are asked only for expo attempts` (an accepted fcm attempt older than 15 min is not in `receiptCalls` and its `provider_receipt_status` stays null).
Existing tests `data contains only notification_id, target_kind, target_id, branch_id` and `posts the documented JSON shape` must still pass: `ExpoPushTransport.send` strips `transport` before posting.

Run: `npx vitest run --project api apps/api/test/worker-push.test.ts 2>&1 | tail -5` — Expected: the three new tests FAIL.

- [ ] **Step 4: Implement the worker changes and `main.ts` wiring**

`push.ts`: `plan()` unchanged (transport-agnostic), `recheck()` selects `d.transport as device_transport` and sets `send.transport`; `checkReceipts` joins `app.device_push_tokens d on d.id = a.device_id` and adds `and d.transport = 'expo'`. `main.ts`: `const fcm = parseFcmEnv(source); const transport = new RoutingPushTransport({ expo: new ExpoPushTransport(fetch, accessToken || undefined), ...(fcm && { fcm: new FcmPushTransport(fetch, fcm) }) });`. `worker.env.example` and `WORKER_HOME_HOST.md` gain `FCM_PROJECT_ID` (no; Firebase project id) and `FCM_SERVICE_ACCOUNT_JSON_B64` (no; base64 of the service-account JSON from 1Password; both empty means Android pushes are not sent and their attempts fail with `transport_unconfigured`).

Run: `npx vitest run --project api apps/api/test/worker-push.test.ts apps/api/test/notify-fcm.test.ts apps/api/test/devices.test.ts 2>&1 | tail -4 && npx -y pnpm@12.4.1 typecheck 2>&1 | tail -1`
Expected: PASS all; typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add apps/api deploy/worker/worker.env.example docs/pilot/WORKER_HOME_HOST.md
git -c core.safecrlf=false commit -m "feat(api): FCM HTTP v1 push transport routed per device transport; receipts stay Expo-only"
```

---

### Task 9: Android push registration, notification building and the inbox tab

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/push/{FirebaseInit.kt,InstallationId.kt,PushRegistrar.kt,PushTokenSource.kt,OmniMessagingService.kt,Notifier.kt,NotificationPermission.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/inbox/{InboxScreen.kt,InboxViewModel.kt,InboxDetailScreen.kt,InboxDetailViewModel.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/push/{PushRegistrarTest.kt,NotifierTest.kt,InstallationIdTest.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/inbox/{InboxViewModelTest.kt,InboxDetailScreenTest.kt}`
- Modify: `app/build.gradle.kts` (`firebase-messaging`), `AndroidManifest.xml` (`POST_NOTIFICATIONS` permission, the service with `com.google.firebase.MESSAGING_EVENT`, `<meta-data android:name="firebase_messaging_auto_init_enabled" android:value="false"/>`), `PilotApp.kt` (`FirebaseInit.initialise(this, BuildInfo.firebase)`), `AppGraph.kt`, `AuthRepository` sign-out hook (clear push registration state, keep installation id), `shell/Tabs.kt` (Inbox tab real), `AppRoot.kt` (notification tap → inbox detail), `scripts/android-gate.sh` (nothing)

**Interfaces:**
- Produces: `object FirebaseInit { fun initialise(app: Application, values: FirebaseValues?): Boolean }` (`FirebaseOptions.Builder().setProjectId().setApplicationId().setApiKey().setGcmSenderId()` + `FirebaseApp.initializeApp(app, options)`; null values → false and push stays off); `class InstallationId(prefs: Prefs)` → `suspend fun get(): String` (UUID v4 lowercase, created once, survives sign-out); `interface PushTokenSource { suspend fun current(): String? ; val updates: Flow<String> }` (`FcmTokenSource` wraps `FirebaseMessaging.getInstance().token` and the service's `onNewToken`; the registration-token path is marked deprecated by Firebase in favour of the Firebase Installation ID, but the FID send path is unverified, so this plan uses tokens and the ledger records that ruling; `firebase_messaging_auto_init_enabled` is false, so `getToken()` is only called once a Firebase app exists); `class PushRegistrar(api, auth, prefs, installationId, tokens: PushTokenSource, permission: () -> PermissionState, scope)` with `fun start()` (collects `auth.session` and `tokens.updates`; registers when Authenticated and a token is known and the `(token, permission, accountId)` triple differs from the last registered one; `PUT /me/devices/{installation_id}/push-token` `{platform: android, transport: fcm, token, permission_state, expected_version?}` with `expected_version` from the last `DeviceRegistered.version` when registering again under the same account; `VERSION_CONFLICT` → re-read `GET /me/devices`, retry once with the current version; `DEVICE_BINDING_CONFLICT` and `PUSH_TOKEN_INVALID` → give up until the token changes; `ApiNetworkError` → retry with backoff 5 s, 30 s, 120 s, same idempotency key) and `fun onSignedOut()` (forgets the last registration, keeps the token); `enum class PermissionState(val wire: String) { granted, denied, unknown }`; `object NotificationPermission { fun state(context): PermissionState }` (`< 33` → granted; else from `checkSelfPermission`), `@Composable fun RequestNotificationPermissionOnce(prefs)` (asks once after the first Home; the answer updates the registrar through `permission()`); `class Notifier(context)` with `const val CHANNEL_ID = "notices"`, `fun ensureChannel()` (`IMPORTANCE_HIGH`, name from `K.INBOX_TITLE` in the current locale, `lockscreenVisibility = VISIBILITY_PRIVATE`), `fun show(data: Map<String, String>)` → `NotificationCompat.Builder` with `setContentTitle(data["title"])`, `setContentText(data["body"])`, `setVisibility(VISIBILITY_PRIVATE)`, `setAutoCancel(true)`, `setContentIntent(PendingIntent to MainActivity with extras notification_id, branch_id)`, `notify(data["notification_id"].hashCode(), …)` (same id for a duplicate push → one entry); `OmniMessagingService : FirebaseMessagingService` (`onMessageReceived` → `Notifier.show(message.data)` when `notification_id` present; `onNewToken` → `FcmTokenSource.publish(token)`); `class InboxViewModel(api, branchId, role: ActingRole)` with `items`, `loadMore()`, `refresh()`, page size `30`, and `class InboxDetailViewModel(api, branchId, role, id)` → `state: Loading | Loaded(notification) | Gone` (`NOT_FOUND` → Gone), marks read once with an idempotency key when `read_at == null`.
- Consumes: `Endpoints` device and notification functions (Task 3), `AuthRepository` (Task 5), `Prefs` (Task 7), `Strings` (Task 4).

- [ ] **Step 1: Failing tests**

`InstallationIdTest`: `is a lowercase uuid v4 and stable across reads`.
`PushRegistrarTest` (fake api recorder, fake token source, `TestScope`):
- `registers once signed in with transport fcm, platform android and the permission state`,
- `a token that rotates while signed out is registered after sign-in` (publish token while NotAuthenticated → no call; sign in → one PUT with the new token),
- `re-registering the same account sends expected_version from the previous answer`,
- `a changed permission state re-registers`,
- `VERSION_CONFLICT reads the devices and retries once with the current version`,
- `DEVICE_BINDING_CONFLICT stops until the token changes`,
- `a network error retries with the same idempotency key`,
- `sign-out forgets the registration so the next sign-in registers again without expected_version`.
`NotifierTest` (Robolectric `ShadowNotificationManager`): `shows a private high-importance notification on the notices channel with the title and body from data`, `two pushes with one notification_id leave one notification`, `the content intent carries notification_id and branch_id`.
`InboxViewModelTest`: `loads 30 then pages with the cursor`, `refresh replaces the list`, `unread items are marked`.
`InboxDetailScreenTest` (compose): `opens the item and marks it read once` (one POST read with an idempotency key; a second composition does not POST again), `a tap for a notification the account cannot read shows inbox.gone` (detail returns 404 NOT_FOUND → `inbox.gone` text, no title/body shown).

Run: `cd apps/android && ./gradlew --no-daemon testDebugUnitTest --tests 'dev.omni.pilot.push.*' --tests 'dev.omni.pilot.inbox.*' 2>&1 | tail -6`
Expected: FAIL, unresolved.

- [ ] **Step 2: Implement; run; expect PASS (16 tests)**

Inbox list rows: title, body (two lines), relative day from `created_at` in `Asia/Jerusalem` (`java.time`), bold when `read_at == null`, `inbox.empty` when empty, `inbox.loadMore` button when `has_more`, pull-to-refresh via `PullToRefreshBox`. The detail screen shows title, body and date; target buttons (`inbox.openHome`, `inbox.openMember`) are left out in this plan because their screens do not exist yet (documented in Task 10). `AppRoot` reads the launch intent's `notification_id`/`branch_id` extras and, when the gate route is Home, navigates to the Inbox tab's detail destination.

- [ ] **Step 3: Emulator check with a local push**

With the local stack, the emulator app signed in as the synthetic trainer (`+972500009999`, code `123456`), and no Firebase values set: `GET /me/devices` shows no device (push off), the inbox lists rows after `pnpm worker` runs one pass with seeded notices (use the existing API test helpers' SQL or `docs/superpowers/plans/2026-10-20-notifications.md` seeding to create one inbox row), and opening a row marks it read. Record the result in the ledger; a real FCM delivery is checked only once the user supplies the Firebase values (Task 10 lists it as open).

- [ ] **Step 4: Commit**

```bash
git add apps/android
git -c core.safecrlf=false commit -m "feat(android): FCM registration, private notifications on the notices channel, inbox tab"
```

---

### Task 10: Documentation, decisions, manifest and the walkthrough record

**Files:**
- Modify: `docs/DECISIONS.md` (rows D267–D272, "Built in plan 26" on D253; byte-level append script), `docs/FRONTEND_PLAN.md` (new section "Native Android plan 1 (plan 26)"), `docs/ARCHITECTURE.md:27-49` (tree: `apps/android/`, `packages/client-core/`, note that `apps/api` is the Hono API), `docs/STATUS.md` (state and next step), `docs/WORKLOG.md` (append the handoff), `docs/pilot/LAUNCH_READINESS.md` (O15: FCM v1 key now lives in the worker env for Android; O19-2 Google client ids; new item: Supabase redirect URLs `omnipilot://reset-password`, `omnipilot://confirm`), `docs/pilot/DATA_MODEL_AND_API.md` §5.7 (transport `fcm`), `docs/API.md` (OpenAPI document location and the generator), `docs/INFRASTRUCTURE.md` (Firebase project, messaging only), `AGENTS.md` technical baseline (one line: native Android app `apps/android`; API host is Hono), `.claude/rules/mobile.md` (native note) or new `.claude/rules/android.md`, `FILE_MANIFEST.json` (updated by the pre-commit hook script `scripts/update-manifest.mjs`)

- [ ] **Step 1: Decision rows**

Rows D267–D272 were committed together with this plan (summaries below for the implementer's reference). In this task only: append ", built in plan 26 (foundation)" to D253's Decision cell and "Built in plan 26" to D267–D272, with a byte-level script that keeps each row's own line ending (the file mixes CRLF and LF; `Edit` is blocked by the line-endings hook), and add any execution ruling that changed a row's content (for example a different AGP or a Firebase installation-id path) to that row's Source cell.

- D267 Native Android foundation and stack — User answers, 2026-10-29 — Plan 26 is the foundation only (project, generated client, strings export, sign-in, WhatsApp phone step, pending/desk/form-of-address screens, five-tab shell with Account, push registration and inbox); appointments and the rest follow in later plans (D155). Kotlin with Jetpack Compose and Material 3 themed with the D143/D144 tokens (Claude ruling), minSdk 26, targetSdk 36 (G5), compileSdk 37, `applicationId` `dev.omni.pilot` with `.dev` on debug builds, Gradle 9.4.1 / AGP 9.2.1 with built-in Kotlin 2.4.21 on JDK 17 (Claude ruling). `apps/android` has no `package.json`; the Android gate is `scripts/android-gate.sh`.
- D268 Push for native Android: FCM HTTP v1 — User answer, 2026-10-29; amends D176 — The native Android app registers an FCM token (transport `fcm`); the worker sends through the FCM HTTP v1 API with a service-account key that lives in 1Password and the worker environment (`FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON_B64`). The Firebase project is the user's and is used for messaging only (Supabase has no push service). The Expo app and the future iOS app keep Expo Push until their own decisions; receipts stay Expo-only. Firebase is initialised from build values, no `google-services.json` in the repo (Claude ruling). Messages are data-only with HIGH priority and a one-day TTL; the app builds a private-visibility notification on the `notices` channel (D179) (Claude ruling).
- D269 Android sign-in methods — User answer, 2026-10-29 — Email + password (verification and reset email) and Google through Android Credential Manager behind the user's OAuth client ids (web client id in the build, Android client ids registered by package and SHA-1). The Google button shows only when `GET /auth/configuration` lists `google` and the build carries a web client id, as in the Expo app. Apple is not applicable on Android.
- D270 OpenAPI 3.1 from the Zod contract — User answer, 2026-10-29 — `packages/api-contract/openapi.json` is generated from the Zod schemas by `scripts/openapi/generate.ts` from a route manifest, committed, and drift-tested; open enums carry `x-open-enum`. Kotlin models are generated from the document by `scripts/openapi/kotlin.mjs` (open enums as value classes, unknown keys ignored); the call layer is hand-written. Schemas that only lived in API routes move into the contract as routes join the manifest (devices in plan 26).
- D271 Strings for Android — User answer, 2026-10-29 — `packages/strings/scripts/generate-kotlin.ts` emits a committed Kotlin lookup (key constants, both catalogs, the three Hebrew forms, the error table, the same LTR-isolate rule); a Vitest drift test and the Android gate keep it current. Android resources are not used for app copy.
- D272 Email links return to the app — User answer, 2026-10-29 — Password reset and sign-up confirmation links redirect to `omnipilot://reset-password` and `omnipilot://confirm`; the app opens a new-password screen for a recovery link and continues the gate for a confirmation. The Supabase dashboard redirect allow-list (staging, production) must list both; local `supabase/config.toml` lists them.
- D253 gets ", built in plan 26 (foundation)" appended to its Decision cell, like D265's "Built in plan 25".

- [ ] **Step 2: Other docs**

`FRONTEND_PLAN.md` section lists the Android layers, the generated files and their regeneration commands, what is a placeholder, and the user actions still open (Firebase values, Google client ids, Supabase redirect URLs, Hebrew copy review of the eight new keys). `STATUS.md` next step: "Native Android plan 2: appointments tab (calendar, booking, appointment detail) and branch tab". `WORKLOG.md` entry in the `COLLABORATION.md` format with the gate output quoted. `.claude/rules/android.md`: Gradle only through the wrapper, never edit generated files, regenerate commands, the emulator commands, no process kills by name.

- [ ] **Step 3: Full verification and the walkthrough record**

Run: `bash scripts/gate.sh 2>&1 | tail -12 && npx -y pnpm@12.4.1 test:desktop 2>&1 | tail -3 && bash scripts/android-gate.sh 2>&1 | tail -6`
Expected: every project green (counts quoted in the WORKLOG), Android unit tests green, lint clean, `app-debug.apk` built, the three drift checks silent.

Emulator walkthrough (record PASS/FAIL per line in the WORKLOG): sign-up with a new email (local Supabase has `enable_confirmations = false`: signed in at once) → form of address → phone `0500009999` → code `123456` → pending (the phone is an unlinked staff phone, so admission answers staff → Home) → five tabs → Account: theme dark, language English flips to LTR live, back to Hebrew, role chips absent for one role, sign out → sign in with the password → Home; forgot password → Mailpit (`http://127.0.0.1:54324`) shows the recovery mail → open the link in the emulator browser → app opens the new-password screen → save → `resetPassword.done`; inbox: one seeded row opens and is marked read.

- [ ] **Step 4: Commit and push**

```bash
git add docs AGENTS.md .claude/rules FILE_MANIFEST.json
git -c core.safecrlf=false commit -m "docs: plan 26 native Android foundation built (D267–D272)"
git push -u origin feat/android-foundation
```
Then open the PR against `feat/desktop-members-branch` with the rulings and deferred minors, ending with the attribution line.
