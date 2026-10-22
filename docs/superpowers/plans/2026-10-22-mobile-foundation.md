# Mobile App Foundation Implementation Plan (plan 9)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Expo iOS/Android app that a pilot user can install as a local development build. They can sign in with email and password, verify their phone, choose a form of address, be admitted or see the pending screen, pass the staff SMS step, and use the inbox and Account. This rests on a shared Zod API contract and a typed client.

**Architecture:**
- **Contract package:** `packages/api-contract` holds the request and response Zod schemas for the routes this plan uses (D195). The API validates requests with these schemas, and its tests parse real responses with them.
- **Client package:** `packages/api-client` is a typed fetch client over the same schemas.
- **Strings package:** `packages/strings` holds the Hebrew and English UI and error copy, keyed by form of address.
- **App:** `apps/mobile` is Expo SDK 58 with Expo Router and an in-house component kit on React Native primitives (D194). It is run on an Android emulator through a local development build (D196).
- **Routing:** one pure function decides where a signed-in user goes. It is tested by table.

**Tech Stack:**
- Expo SDK 58 (`expo` 58.0.x, React Native 0.88, React 19.3) with `expo-router` 58.x.
- `@supabase/supabase-js` 2.118.x for sign-in and the session.
- `@tanstack/react-query` 5.x.
- Zod 4.6.7, the same version as the API.
- Tests: `jest-expo` 58.x with `@testing-library/react-native` 14.x for the app, and Vitest for the packages.
- pnpm 12.4.1 isolated installs, which are supported since SDK 54. Node 26.

**Spec:**
- `docs/DECISIONS.md`: D193–D196, plus D091–D097, D143–D146, D149, D152, D160.
- `docs/pilot/SCREEN_JOURNEYS.md`: §2 tokens and §5 screens S-01 to S-08.
- `docs/pilot/AUTHENTICATION.md`.
- `docs/pilot/DATA_MODEL_AND_API.md` §5 (routes and envelopes) and §6 (codes).

## Global Constraints

- **Versions:**
  - Node 26 (`.nvmrc`) and `packageManager: pnpm@12.4.1`.
  - Expo SDK 58. Scaffold with `--template default@sdk-58`, because `create-expo-app@latest` still produces SDK 57.
  - Every Expo-managed dependency is added with `npx expo install` so it matches SDK 58.
- **Secrets:**
  - The app only ever holds the Supabase **publishable** key. No service-role key, database URL or other server secret appears in `apps/mobile`, in `EXPO_PUBLIC_*` variables, or in any committed file.
  - The app's configuration is exactly `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_PILOT_BRANCH_ID`. They live in `apps/mobile/.env.local`, which is gitignored, with `apps/mobile/.env.example` committed.
- **No cloud:**
  - No EAS, Expo account, Firebase, Google Cloud OAuth client or Apple setup.
  - Google and Apple buttons render only when `GET /auth/configuration` lists the method **and** a native client is configured. In this plan neither is configured, so only email and password show.
  - Passkey UI renders only when `passkey_supported` is true, which the API currently reports as false.
  - Push-token registration is out of scope, because it needs Firebase.
- **Language and direction:**
  - Hebrew (`he`) and RTL are the default; English (`en`) and LTR are secondary.
  - Changing language saves `PATCH /me/preferences` and then reloads the app so the direction applies.
  - Phone numbers, emails, codes, dates and times render in LTR isolates inside RTL text.
- **Colors (light / dark):**

  | Token | Light | Dark |
  |---|---|---|
  | `bg` | `#FFFFFF` | `#0B0B0B` |
  | `surface` | `#F5F5F3` | `#171717` |
  | `text` | `#111111` | `#F5F5F5` |
  | `muted` | `#595959` | `#A6A6A6` |
  | `border` | `#E3E3E0` | `#2C2C2C` |
  | `accent` | `#FFC800` | `#FFC800` |
  | `onAccent` | `#111111` | `#111111` |
  | `danger` | `#B42318` | `#F97066` |
  | `success` | `#067647` | `#47CD89` |

- **Theme rules:**
  - Yellow is never text on white. In light mode `accent` is only a fill under `onAccent` text, or a thick marker.
  - The theme follows the device by default. Account offers light, dark or device, and that choice is stored **on the device**, not on the server.
- **Copy:**
  - Every user-visible string comes from `@omni/strings`, in Hebrew (masculine, feminine and slash forms) and English.
  - An account whose `form_of_address` is `prefer_not_to_say` or not yet set reads the slash form (D152).
  - Hebrew copy is the SCREEN_JOURNEYS §5 wording where it exists. Other Hebrew copy is marked `// draft copy` for the user's review.
- **Requests:**
  - Every mutating call sends an `Idempotency-Key` of 16–128 printable ASCII characters. A retry of the same user action reuses its key.
  - Branch routes send `X-Acting-Role`.
  - `expected_version` is a body field.
- **Logging:** SMS codes, passwords and tokens are never logged or put in error reports. Code inputs use `textContentType="oneTimeCode"` and `autoComplete="sms-otp"`.
- **Fixtures:** synthetic only. Locally, the only phone that receives a code is `+972500009999`, whose code is `123456` (`supabase/config.toml` `[auth.sms.test_otp]`).

## Review Focus

1. **Session ends mid-use.** A session expires, is revoked or the account is recovery-locked. Any call answering `UNAUTHENTICATED` or `SESSION_REVOKED` clears the local session and lands on sign-in, with no spinner loop. The test is in Task 5.
2. **Double tap or network retry on a code or admission submit.** A double tap, or a retry after a timeout, sends the same `Idempotency-Key`, so the server records one operation. The button is disabled while the request is pending. The tests are in Tasks 2 and 6.
3. **Rate limits.** `RATE_LIMITED` with `retry_after_seconds` on a phone challenge or admission check shows a countdown and disables resend or check-again until it ends. The tests are in Tasks 2 and 6.
4. **Mixed-direction text.** `+972 50-000-9999` and an email address shown inside a Hebrew sentence read left-to-right, not reversed. The test is in Task 4.
5. **Form of address missing.** With `form_of_address` absent or `prefer_not_to_say`, every Hebrew string resolves to its slash form, and no key is missing in any form or language. The tests are in Task 3.

---

## File Structure

```
packages/api-contract/              @omni/api-contract (source-only, like booking-domain)
  src/envelope.ts                   Ok/OkList/Problem schemas, ProblemCode
  src/auth.ts                       configuration, phone/staff challenges, admission, signout
  src/me.ts                         /me, signup-profile, preferences
  src/inbox.ts                      notification list/item/read
  src/index.ts
  test/contract.test.ts
packages/api-client/                @omni/api-client
  src/client.ts                     createApiClient, ApiProblem
  src/idempotency.ts                newIdempotencyKey
  src/index.ts
  test/client.test.ts
packages/strings/                   @omni/strings
  src/catalog.he.ts  src/catalog.en.ts  src/errors.ts  src/index.ts
  test/strings.test.ts
apps/api/src/routes/{me,phone,admission,staff,inbox}.ts   import schemas from @omni/api-contract
apps/api/test/contract-responses.test.ts
apps/mobile/                        @omni/mobile (Expo SDK 58)
  app.config.ts  metro.config.js  jest.config.js  tsconfig.json  .env.example  README.md
  app/_layout.tsx                   providers + gate redirect
  app/(auth)/sign-in.tsx            S-01
  app/(onboarding)/form-of-address.tsx  phone.tsx  pending.tsx   S-08, S-02, S-03
  app/staff-step-up.tsx             S-04
  app/(tabs)/_layout.tsx  home.tsx  inbox/index.tsx  inbox/[id].tsx  account.tsx   S-05, S-06
  src/theme/  tokens.ts  ThemeProvider.tsx
  src/i18n/   LocaleProvider.tsx  reload.ts
  src/ui/     Screen.tsx Text.tsx Button.tsx TextField.tsx CodeField.tsx ListRow.tsx Banner.tsx Ltr.tsx
  src/session/ supabase.ts  secureStorage.ts  SessionProvider.tsx  api.ts
  src/gate.ts                       nextRoute (pure)
  test/…                            jest tests mirroring src/ and app/
```

---

### Task 1: Shared API contract (`@omni/api-contract`) and API adoption

**Files:**
- Create: `packages/api-contract/{package.json,tsconfig.json,src/*.ts,test/contract.test.ts}`
- Modify:
  - `apps/api/package.json`: add `"@omni/api-contract": "workspace:*"`.
  - `apps/api/src/routes/me.ts`: import `PreferencesBody`, `SignupProfileBody` and `SignoutBody` instead of defining them inline.
  - `apps/api/src/routes/phone.ts`, `admission.ts` and `staff.ts`: replace the manual `stringField` and regex checks with `parseBody(body, <Schema>)`.
  - `apps/api/src/routes/inbox.ts`: replace the query whitelist with `parseQuery`.
  - Root `package.json` `typecheck`: add `npx tsc -p packages/api-contract/tsconfig.json`.
- Test:
  - `packages/api-contract/test/contract.test.ts`, which the Vitest `domain` project picks up through `packages/*/test/**`.
  - `apps/api/test/contract-responses.test.ts`.

**Interfaces:**
- Response schemas use `z.object`, which tolerates unknown keys, and open enums for values the server may extend: notification kind, admission `state`, `signup_methods`, `staff_roles` and `capabilities`. Installed store apps lag the API (D119), so an additive server change must not break them. Request schemas stay strict. `contract-responses.test.ts` parses with `.strict()` variants, so drift is still caught on the server side.
- Produces, from `@omni/api-contract`. Every schema is exported along with `type X = z.output<typeof X>`.
  - **Envelopes:**
    - `Ok(data)`, which wraps as `{data, operation_id?, request_id}`.
    - `OkList(item)`, which wraps as `{data: item[], page: {next_cursor, has_more, as_of, next_since?}, request_id}`.
    - `Problem`, with fields `{type, title, status, code, detail, request_id, retry_after_seconds?, current_version?, field_errors?: {field, message}[]}`, all other keys passthrough.
    - `ProblemCode = ErrorCode`, re-exported from `@omni/booking-domain`.
  - **Requests:**
    - `PhoneChallengeBody {phone_e164}`, matching E.164 `^\+[1-9]\d{7,14}$` (the regex currently in `phone.ts`).
    - `PhoneVerifyBody {code}`, six digits.
    - `AdmissionCheckBody {branch_id: uuid}`, strict.
    - `StaffChallengeBody {branch_id: uuid, method: 'sms'|'passkey'}`.
    - `StaffVerifyBody {sms_code}`, six digits.
    - `SignupProfileBody`, `PreferencesBody` and `SignoutBody`, moved verbatim from `me.ts`.
    - `InboxQuery {unread_only?, since?, cursor?, limit?}`.
  - **Responses:**
    - `AuthConfiguration {signup_methods: ('google'|'email_password'|'apple')[], passkey_supported: boolean, phone_code_digits: number}`.
    - `Me {account_id, account_version, language: 'he'|'en', form_of_address?: 'masculine'|'feminine'|'prefer_not_to_say', profile_completion_required, phone_verification_required, branches: MeBranch[], capabilities: string[], passkey_enrollment_available: boolean}`.
    - `MeBranch {branch_id, admission?: 'admitted'|'revoked'|'pending', member_id?, member_active?, staff_roles: ('trainer'|'consultant'|'receptionist'|'manager')[], staff_step_up_required: boolean}`. This mirrors `app.me_branches()` in `supabase/migrations/20261019002100_me_and_signout.sql`; `jsonb_strip_nulls` makes absent keys optional.
    - `Preferences {language, form_of_address?, version, updated_at}`.
    - `PhoneChallengeIssued` and `StaffChallengeIssued`: exactly the `data` objects those routes return today.
    - `PhoneVerified {verified: true, next: 'admission'}`.
    - `AdmissionResult {state: 'admitted'|'pending'|…, member?: {id, branch_id, active}, branch_whatsapp_url: string|null}`.
    - `StaffVerified`, `Notification` and `NotificationRead`: exactly what the routes return today.
- Rule for the "exactly what the route returns today" schemas: read the route's `return { status, data }` and write the schema to match it field for field. Do not change any response.

- [ ] **Step 1: Write the failing contract unit tests** (`contract.test.ts`).
  - `PhoneChallengeBody` accepts `{phone_e164:'+972500009999'}` and rejects `'0500009999'` and extra keys.
  - `PhoneVerifyBody` rejects `'12345'` and `'12345a'`.
  - `PreferencesBody` rejects `{expected_version:1}`, which has neither `language` nor `form_of_address`.
  - `Me` parses a fixture with `branches:[{branch_id, staff_roles:[], staff_step_up_required:false}]`, where `admission` is absent.
  - `Problem` keeps an unknown extra key.
- [ ] **Step 2: Run them and confirm they fail.** Command: `./node_modules/.bin/vitest run --project domain contract`. Expected: FAIL, because the module is not found.
- [ ] **Step 3: Create the package.**
  - `package.json`: `name: "@omni/api-contract"`, `exports: {".": "./src/index.ts"}`, dependencies `zod: 4.6.7` and `@omni/booking-domain: workspace:*`.
  - `tsconfig.json`: extends `../../tsconfig.base.json`.
  - Write the schemas listed above.
- [ ] **Step 4: Confirm they pass.** Run the same command. Expected: PASS.
- [ ] **Step 5: Write the failing API response test** (`apps/api/test/contract-responses.test.ts`).
  - Use the existing `apps/api/test/support` harness, the same way `me.test.ts`, `phone-challenge.test.ts`, `admission.test.ts`, `staff-step-up.test.ts` and `inbox.test.ts` set up actors and fakes.
  - Call each in-scope route once on its success path, and parse the body with `Ok(<Schema>)` or `OkList(<Schema>)` using `.parse`, not `.safeParse`.
  - Call one invalid body per converted route, and assert status 400 with `Problem.parse(body).code === 'INVALID_REQUEST'`.
- [ ] **Step 6: Run it.** Command: `./node_modules/.bin/vitest run --project api contract-responses`. Expected: it passes for routes already matching, and fails to import or parse until the routes use the contract.
- [ ] **Step 7: Switch the routes to the contract schemas.**
  - Use `parseBody`, and add a sibling `parseQuery` in `http/body.ts` with the same error mapping.
  - Keep `secretFields: ['code']` and `['sms_code']`.
  - Keep every error code the existing tests assert. Where an existing test asserts the absence of `field_errors`, keep that test and strip `field_errors` for secret fields only.
- [ ] **Step 8: Run the full gate.** Run typecheck (all tsconfigs, including the new one), then `vitest --project domain`, `--project db` and `--project api`. Expected: all pass. The api count is 834 plus the new tests.
- [ ] **Step 9: Commit.** Message: `feat(contract): shared Zod API contract for sign-in, account and inbox (D195)`.

### Task 2: Typed API client (`@omni/api-client`)

**Files:**
- Create: `packages/api-client/{package.json,tsconfig.json,src/client.ts,src/idempotency.ts,src/index.ts,test/client.test.ts}`
- Modify: root `package.json` `typecheck`.

**Interfaces:**
- Consumes: Task 1 schemas.
- Produces:
  ```ts
  type ActingRole = 'member' | 'trainer' | 'consultant' | 'receptionist' | 'manager';
  interface ApiClientOptions {
    baseUrl: string;                                   // e.g. http://10.0.2.2:8787
    getAccessToken: () => Promise<string | null>;
    fetch?: typeof fetch;
    newIdempotencyKey?: () => string;
  }
  interface Mutation { idempotencyKey?: string }       // pass the same key to retry the same user action
  class ApiProblem extends Error { status: number; code: ProblemCode; retryAfterSeconds?: number;
                                   fieldErrors: {field: string; message: string}[]; requestId?: string }
  class ApiNetworkError extends Error {}               // fetch threw or timed out; safe to retry with the same key
  function createApiClient(o: ApiClientOptions): {
    authConfiguration(): Promise<AuthConfiguration>;
    me(): Promise<Me>;
    putSignupProfile(b: SignupProfileBody, m?: Mutation): Promise<Preferences>;
    patchPreferences(b: PreferencesBody, m?: Mutation): Promise<Preferences>;
    signOut(b?: SignoutBody, m?: Mutation): Promise<void>;
    startPhoneChallenge(b: PhoneChallengeBody, m?: Mutation): Promise<PhoneChallengeIssued>;
    verifyPhoneChallenge(id: string, b: PhoneVerifyBody, m?: Mutation): Promise<PhoneVerified>;
    checkAdmission(b: AdmissionCheckBody, m?: Mutation): Promise<AdmissionResult>;
    startStaffChallenge(b: StaffChallengeBody, m?: Mutation): Promise<StaffChallengeIssued>;
    verifyStaffChallenge(id: string, b: StaffVerifyBody, m?: Mutation): Promise<StaffVerified>;
    notifications(branchId: string, role: ActingRole, q?: InboxQuery): Promise<OkList<Notification>>;
    notification(branchId: string, role: ActingRole, id: string): Promise<Notification>;
    markNotificationRead(branchId: string, role: ActingRole, id: string, m?: Mutation): Promise<NotificationRead>;
  };
  function newIdempotencyKey(): string;                // 32 lowercase hex chars from crypto.getRandomValues
  ```

- [ ] **Step 1: Write the failing tests** (`client.test.ts`, with a stub `fetch` that records requests).
  - Requests go to `${baseUrl}/api/v1/...` with `Authorization: Bearer <token>`. A `null` token sends no Authorization header.
  - A mutating call sends `Idempotency-Key` matching `/^[\x21-\x7e]{16,128}$/`, and passing `{idempotencyKey:'k'.repeat(20)}` sends exactly that key.
  - `notifications(b,'member')` sends `X-Acting-Role: member` to `/api/v1/branches/${b}/me/notifications`.
  - A 429 problem body `{code:'RATE_LIMITED', retry_after_seconds: 30, …}` rejects with `ApiProblem` where `code==='RATE_LIMITED'` and `retryAfterSeconds===30`.
  - A 200 body that fails its schema rejects with an `Error` whose message names the route. This is how contract drift shows up.
  - A thrown `TypeError` from fetch rejects with `ApiNetworkError`.
  - A non-JSON 502 rejects with `ApiProblem` with `status 502` and `code 'TEMPORARILY_UNAVAILABLE'`.
- [ ] **Step 2: Confirm they fail.** Command: `./node_modules/.bin/vitest run --project domain client`. Expected: FAIL.
- [ ] **Step 3: Implement `createApiClient` and `newIdempotencyKey`.**
  - Unwrap `data` from `Ok`.
  - Parse with the contract schemas.
  - Set no automatic retries. The caller retries by passing the same key.
- [ ] **Step 4: Confirm they pass, then run typecheck.** Expected: PASS, and `tsc` exits 0.
- [ ] **Step 5: Commit.** Message: `feat(api-client): typed fetch client over the shared contract`.

### Task 3: Strings (`@omni/strings`)

**Files:**
- Create: `packages/strings/{package.json,tsconfig.json,src/catalog.he.ts,src/catalog.en.ts,src/errors.ts,src/index.ts,test/strings.test.ts}`
- Modify: root `package.json` `typecheck`.

**Interfaces:**
- Consumes: `Form` (`'masculine'|'feminine'|'slash'`) and `ErrorCode`, both from `@omni/booking-domain`.
- Produces:
  ```ts
  type Lang = 'he' | 'en';
  type FormOfAddress = 'masculine' | 'feminine' | 'prefer_not_to_say';
  function formFor(f: FormOfAddress | null | undefined): Form;   // prefer_not_to_say | null | undefined -> 'slash'
  type StringKey = keyof typeof en;                              // en catalog defines the key set
  function t(key: StringKey, ctx: { lang: Lang; form: Form }, args?: Record<string, string | number>): string;
  function errorMessage(code: ErrorCode, ctx: { lang: Lang; form: Form }): string;
  ```
- Catalog shapes:
  - `he: Record<StringKey, string | Record<Form, string>>`. A plain string is the same in all forms.
  - `en: Record<StringKey, string>`.
  - Placeholders are written `{name}` and replaced from `args`. A missing arg throws in tests and in development.
- Keys cover S-01 to S-08 and the tab and Account labels used in Tasks 6–7, plus `errorMessage` for **every** `ErrorCode`.
  - Hebrew wording comes from SCREEN_JOURNEYS §5 where given. Two examples: S-03 is `"המספר שלך עדיין לא רשום בסניף. פנה/י לקבלה כדי להשלים את ההרשמה."`, with masculine `פנה` and feminine `פני`. S-08 offers `לשון זכר · לשון נקבה · מעדיף/ה לא לציין`.

- [ ] **Step 1: Write the failing tests.**
  - Every `en` key exists in `he`.
  - Every `he` entry that is a `Record<Form,…>` has all three forms non-empty.
  - Every `ErrorCode` key of `ERROR_HTTP_STATUS` has a Hebrew and an English `errorMessage`.
  - `formFor(undefined)`, `formFor(null)` and `formFor('prefer_not_to_say')` all return `'slash'`.
  - For the S-03 pending text: the slash form contains `פנה/י`, the feminine form contains `פני` and not `/`, and the masculine form contains `פנה ` and not `/`.
  - `t('phone.codeSentTo', …, {phone:'+972500009999'})` contains `+972500009999` wrapped in U+2066/U+2069 LTR isolates.
  - `t` with a missing arg throws.
- [ ] **Step 2: Confirm they fail.** Command: `./node_modules/.bin/vitest run --project domain strings`. Expected: FAIL.
- [ ] **Step 3: Implement the catalogs and `t`, `formFor` and `errorMessage`.**
  - `t` wraps every `{phone}`, `{email}`, `{code}`, `{date}` and `{time}` argument in `⁦…⁩`.
  - Hebrew strings not taken from SCREEN_JOURNEYS carry a `// draft copy` comment.
- [ ] **Step 4: Confirm they pass, then run typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(strings): Hebrew/English UI and error copy by form of address (D149, D152)`.

### Task 4: Expo app shell, theme, direction and component kit

**Files:**
- Create the `apps/mobile` scaffold:
  - Run `npx create-expo-app@latest apps/mobile --template default@sdk-58 --no-install`.
  - Then strip the template's example screens.
  - Set `name: "@omni/mobile"` and add workspace deps on the three packages.
- Create:
  - `app.config.ts`:
    - App name `GymBro (dev)`, provisional, and Android package `dev.omni.pilot`, also provisional. The final IDs are chosen before store setup and recorded in `apps/mobile/README.md`.
    - `userInterfaceStyle: 'automatic'`.
    - The `expo-localization` plugin with `supportsRTL: true`.
    - `extra` reads the four `EXPO_PUBLIC_*` variables.
    - Android `usesCleartextTraffic` only when `APP_VARIANT=development`, for `http://10.0.2.2`.
  - `metro.config.js`: the default `expo/metro-config`, with no manual `watchFolders`.
  - `jest.config.js`: the `jest-expo` preset.
  - `tsconfig.json`: extends `expo/tsconfig.base` with `strict`.
  - `.env.example` and `README.md`, which covers Android Studio, JDK, `ANDROID_HOME`, emulator, `npx expo run:android`, and `10.0.2.2` for the host.
  - `src/theme/tokens.ts`, `src/theme/ThemeProvider.tsx`, `src/i18n/LocaleProvider.tsx`, `src/i18n/reload.ts`.
  - `src/ui/{Screen,Text,Button,TextField,CodeField,ListRow,Banner,Ltr}.tsx`.
  - Tests under `apps/mobile/test/`.
- Modify:
  - `.gitignore`: add `apps/mobile/.env.local`, `apps/mobile/android/` and `apps/mobile/ios/`. Native folders are generated by prebuild and not committed.
  - Root `package.json`: add `"test:app": "pnpm --filter @omni/mobile test"`, and add `apps/mobile` to `typecheck` as `npx tsc -p apps/mobile/tsconfig.json`.
  - `.github/workflows/ci.yml`: add a `pnpm test:app` step after `pnpm test`.

**Interfaces:**
- Produces:
  ```ts
  // tokens.ts
  type ThemeName = 'light' | 'dark';
  const tokens: Record<ThemeName, { bg; surface; text; muted; border; accent; onAccent; danger; success: string }>;
  // ThemeProvider.tsx
  type ThemePreference = 'system' | 'light' | 'dark';   // stored on device under key 'theme-preference'
  function useTheme(): { name: ThemeName; colors: typeof tokens.light; preference: ThemePreference;
                         setPreference(p: ThemePreference): Promise<void> };
  // LocaleProvider.tsx
  function useLocale(): { lang: Lang; form: Form; isRTL: boolean; t: (k: StringKey, args?) => string };
  function applyDirection(lang: Lang): boolean;  // I18nManager.allowRTL/forceRTL(lang==='he'); returns true if a reload is needed
  // reload.ts
  function reloadApp(): Promise<void>;            // DevSettings.reload() in __DEV__, Updates.reloadAsync() otherwise
  // ui
  Button({ title, onPress, variant?: 'primary'|'secondary'|'danger', disabled?, loading?, testID? })
  TextField({ label, value, onChangeText, error?, secure?, keyboardType?, testID? })
  CodeField({ length: 6, value, onChange, testID? })   // oneTimeCode / sms-otp, digits only
  Ltr({ children })                                      // writingDirection 'ltr' isolate for numbers, phones, emails
  ```
- The language source before sign-in is the device locale: Hebrew if it starts with `he` or `iw`, otherwise English. After sign-in the source is `Me.language`. `LocaleProvider` takes `form` from `formFor(me?.form_of_address)`.

- [ ] **Step 1: Write the failing tests.**
  - The primary `Button` renders its label in `onAccent` (`#111111`) on an `accent` fill in both themes.
  - No component renders text with color `#FFC800` on `bg #FFFFFF`. Render each `ui` component in light theme and walk the style tree.
  - `ThemeProvider` with preference `'system'` follows a mocked `useColorScheme()` of `'dark'`, and `setPreference('light')` persists to AsyncStorage key `theme-preference`.
  - `applyDirection('he')` returns true when `I18nManager.isRTL` is false, and calls `forceRTL(true)`.
  - Review Focus 4: `<Ltr>+972 50-000-9999</Ltr>` inside an RTL `Text` renders a child with `writingDirection: 'ltr'`.
  - Disabled or loading `Button` does not call `onPress` when pressed twice.
- [ ] **Step 2: Confirm they fail.** Command: `pnpm --filter @omni/mobile test` (or `npx -y pnpm@12.4.1 --filter @omni/mobile test`). Expected: FAIL.
- [ ] **Step 3: Implement the tokens, providers and components.** Use `I18nManager` and `expo-localization`. Store the theme preference in `@react-native-async-storage/async-storage`.
- [ ] **Step 4: Confirm they pass, then run the app typecheck.** Expected: PASS, and `tsc -p apps/mobile` exits 0.
- [ ] **Step 5: Check the app bundles without a device.** Command: `cd apps/mobile && npx expo export --platform android --output-dir "$TEMP/omni-export"`. Expected: exit 0. This proves Metro resolves the workspace packages under pnpm's isolated installs. If it fails on a package, use the documented fallback `nodeLinker: hoisted` in `pnpm-workspace.yaml` and record the cause.
- [ ] **Step 6: Commit.** Message: `feat(mobile): Expo SDK 58 shell, theme tokens, RTL and component kit (D194)`.

### Task 5: Session, API wiring and routing gate

**Files:**
- Create:
  - `apps/mobile/src/session/secureStorage.ts`
  - `apps/mobile/src/session/supabase.ts`
  - `apps/mobile/src/session/SessionProvider.tsx`
  - `apps/mobile/src/session/api.ts`
  - `apps/mobile/src/gate.ts`
  - `apps/mobile/app/_layout.tsx`
  - Tests `test/gate.test.ts` and `test/session.test.tsx`.

**Interfaces:**
- Produces:
  ```ts
  // secureStorage.ts — the LargeSecureStore pattern from Supabase's Expo guide: a random 256-bit key in
  // expo-secure-store, the AES-CTR-encrypted session in AsyncStorage (SecureStore values are size-limited)
  const largeSecureStore: { getItem(k): Promise<string|null>; setItem(k, v): Promise<void>; removeItem(k): Promise<void> };
  // supabase.ts
  const supabase: SupabaseClient;   // storage: largeSecureStore, autoRefreshToken: true, persistSession: true,
                                    // detectSessionInUrl: false; AppState active -> startAutoRefresh, else stopAutoRefresh
  // SessionProvider.tsx
  function useSession(): { session: Session | null; ready: boolean; signOut(): Promise<void> };
  function useMe(): UseQueryResult<Me>;                    // query key ['me'], enabled when session != null
  function useActingRole(): { role: ActingRole | null; branchId: string | null; setRole(r: ActingRole): Promise<void> };
  // api.ts
  function useApi(): ReturnType<typeof createApiClient>;  // getAccessToken from supabase.auth.getSession()
  // gate.ts
  type Route = '/sign-in' | '/form-of-address' | '/phone' | '/pending' | '/staff-step-up' | '/home';
  function nextRoute(s: { session: boolean; me: Me | undefined; pilotBranchId: string; actingRole: ActingRole | null }): Route | 'loading';
  function rolesAt(me: Me, branchId: string): ActingRole[];  // 'member' if admission==='admitted', plus staff_roles
  ```
- The `nextRoute` rules are listed in order, and the first match wins:
  1. No session goes to `/sign-in`.
  2. `me` undefined is `loading`.
  3. `phone_verification_required` goes to `/phone`.
  4. `profile_completion_required` goes to `/form-of-address`. S-08 comes after S-02, per the SCREEN_JOURNEYS S-08 row and journey J1.
  5. `rolesAt(me, pilotBranchId)` empty goes to `/pending`.
  6. An acting role (or the default role) that is a staff role at a branch with `staff_step_up_required` goes to `/staff-step-up`.
  7. Otherwise `/home`.
- The default acting role is the first staff role in the order `manager`, `receptionist`, `consultant`, `trainer`, and otherwise `member`. The chosen role is stored on the device.
- Global error handling: a query or mutation failing with `ApiProblem` code `UNAUTHENTICATED` or `SESSION_REVOKED` calls `signOut()`, which clears Supabase's local session and the query cache.
  - `ADMISSION_REQUIRED` invalidates `['me']`.
  - `STAFF_STEP_UP_REQUIRED` invalidates `['me']`, which re-runs the gate.

- [ ] **Step 1: Write the failing `gate.test.ts`.** It is a table with one row per rule above, plus these rows:
  - An admitted member who is also an active trainer, with the trainer step-up still required: acting role `trainer` goes to `/staff-step-up`, and acting role `member` goes to `/home`.
  - `admission:'pending'` at the pilot branch and no staff roles goes to `/pending`.
  - `admission:'revoked'` goes to `/pending`.
  - `rolesAt` for `{admission:'admitted', staff_roles:['trainer']}` gives `['member','trainer']`.
- [ ] **Step 2: Write the failing `session.test.tsx`** (Review Focus 1). With a mocked API client whose `me()` rejects with `ApiProblem` `SESSION_REVOKED`, the provider calls `supabase.auth.signOut` once, the query cache is cleared, and the root layout shows `/sign-in`.
- [ ] **Step 3: Confirm they fail.** Command: `pnpm --filter @omni/mobile test gate session`. Expected: FAIL.
- [ ] **Step 4: Implement the storage adapter, client, providers, gate and root layout.**
  - The root layout wires `QueryClientProvider`, the theme, locale and session providers, plus a `<Redirect>` to `nextRoute(...)` whenever the result differs from the current segment group.
  - Add TanStack's React Native `focusManager` (AppState) and `onlineManager` (`@react-native-community/netinfo`).
- [ ] **Step 5: Confirm they pass, then run typecheck.** Expected: PASS.
- [ ] **Step 6: Commit.** Message: `feat(mobile): session storage, API wiring and the routing gate`.

### Task 6: Sign-in and onboarding screens (S-01, S-08, S-02, S-03, S-04)

**Files:**
- Create:
  - `app/(auth)/sign-in.tsx`
  - `app/(onboarding)/form-of-address.tsx`, `phone.tsx` and `pending.tsx`
  - `app/staff-step-up.tsx`
  - `src/ui/useCountdown.ts`
  - Tests `test/screens/*.test.tsx`.
- Add the logo asset `assets/logo.png`, copied from `docs/assets/golds-gym-logo-user-supplied.png`.

**Interfaces:**
- Consumes: `useApi`, `useMe`, `useActingRole` (Task 5), `t` (Task 3) and the `ui` kit (Task 4).
- Produces: `useCountdown(seconds: number): { remaining: number; running: boolean; start(s: number): void }`.
- The submit rule applies to every screen. A screen creates its `idempotencyKey` once per user action, using `useRef(newIdempotencyKey())`, and replaces it only after a success or a non-retryable problem. A retry after `ApiNetworkError` reuses the key. Buttons are `loading` while a request is pending.

What each screen does:
- **S-01:**
  - Email and password sign-in through `supabase.auth.signInWithPassword`, and sign-up through `signUp`. Show a "check your email" state when `signUp` returns no session.
  - Password reset through `resetPasswordForEmail`.
  - Google and Apple buttons render only if `authConfiguration().signup_methods` includes the method **and** the app config has the matching native client flag. Neither flag exists in this plan.
  - Supabase errors show `t` messages: wrong credentials, and email not confirmed.
- **S-08:** three choices (masculine, feminine, prefer not to say) call `putSignupProfile({form_of_address, expected_version: me.account_version})`.
  - On `VERSION_CONFLICT`, refetch `['me']` and retry once with the new version.
- **S-02:**
  - The phone field defaults to `+972` and normalizes local `05X…` to E.164 before sending.
  - It calls `startPhoneChallenge`, then shows `CodeField`, then calls `verifyPhoneChallenge`.
  - On success, call `supabase.auth.refreshSession()`, then `checkAdmission({branch_id: EXPO_PUBLIC_PILOT_BRANCH_ID})`, then invalidate `['me']`. The verify answers `next: 'admission'`, and `me.branches` has no entry for a branch until a check has run, so without this call a pre-registered member would land on S-03.
  - A failed admission check (network error or rate limit) still invalidates `['me']`; S-03 then offers the check again.
  - It always shows the D181 neutral text, so it never reveals whether the number is registered.
  - Resend is disabled for the countdown. Use `retry_after_seconds` from `RATE_LIMITED` or the challenge response, and otherwise 60 s, matching `max_frequency = "60s"`.
  - A "change number" link returns to the phone field.
- **S-03:**
  - It shows the pending text and a WhatsApp button, which opens `branch_whatsapp_url` through `Linking.openURL` and is hidden when that value is null.
  - "Check again" calls `checkAdmission({branch_id: EXPO_PUBLIC_PILOT_BRANCH_ID})`, then invalidates `['me']`.
  - `RATE_LIMITED` starts a countdown.
- **S-04:** calls `startStaffChallenge({branch_id, method:'sms'})`, then `CodeField`, then `verifyStaffChallenge`, then invalidates `['me']`.
  - Passkey sign-in shows only if `passkey_supported`.
  - A "switch to member" link shows when the user also has the `member` role.

- [ ] **Step 1: Write the failing screen tests** (React Native Testing Library, with a mocked `useApi` and `supabase`).
  - **Sign-in:** a valid email and password call `signInWithPassword` once. `signup_methods: ['google','email_password']` with no native flag renders no Google button.
  - **Form of address:** tapping לשון נקבה calls `putSignupProfile({form_of_address:'feminine', expected_version: 3})` for `me.account_version 3`.
  - **Phone:**
    - After a successful verify, `checkAdmission` is called once with the pilot branch id, before `['me']` is invalidated.
    - `0500009999` is sent as `+972500009999`.
    - Pressing verify twice while pending sends one request.
    - After an `ApiNetworkError`, the retry sends the **same** `Idempotency-Key` (Review Focus 2).
    - The phone is shown inside `Ltr`.
  - **Phone rate limit (Review Focus 3):** `RATE_LIMITED` with `retryAfterSeconds 30` disables resend and shows 30. After advancing fake timers 30 s, resend is enabled.
  - **Pending:**
    - "Check again" calls `checkAdmission` with the pilot branch id.
    - A null `branch_whatsapp_url` hides the WhatsApp button.
    - `RATE_LIMITED` disables "check again" for its countdown.
  - **Staff step-up:** a six-digit code calls `verifyStaffChallenge(id, {sms_code})`, and the screen never renders the code in any log call. Spy on `console`.
- [ ] **Step 2: Confirm they fail.** Command: `pnpm --filter @omni/mobile test screens`. Expected: FAIL.
- [ ] **Step 3: Implement the five screens and `useCountdown`.**
- [ ] **Step 4: Confirm they pass, then run typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(mobile): sign-in, phone code, form of address, pending and staff step-up screens (S-01..S-04, S-08)`.

### Task 7: Tabs, inbox and Account (S-05, S-06)

**Files:**
- Create:
  - `app/(tabs)/_layout.tsx` and `home.tsx`
  - `app/(tabs)/inbox/index.tsx` and `[id].tsx`
  - `app/(tabs)/account.tsx`
  - Tests.

What each part does:
- **Tabs:** בית, התראות and חשבון for every role. The tab bar marks the active tab with a thick `accent` bar, not yellow text.
- **Home:** a placeholder per acting role, saying "the role screens arrive in a later plan". Its strings are keyed `home.placeholder.<role>`.
- **Inbox:**
  - A list from `notifications(pilotBranchId, actingRole, {limit: 30})` with cursor paging, newest first, and unread items marked.
  - Empty state: `"אין התראות חדשות"`.
  - The detail screen calls `markNotificationRead` once when the item is unread.
  - An item that no longer exists returns `NOT_FOUND` and shows the "no longer exists" state.
- **Account:**
  - Verified phone, read-only, in `Ltr`.
  - Appearance: light, dark or device, via `setPreference`.
  - Language: Hebrew or English. It calls `patchPreferences({language, expected_version})` and then, if `applyDirection` returns true, `reloadApp()`.
  - Form of address: `patchPreferences({form_of_address, …})`.
  - Acting-role chips appear when `rolesAt(...)` has more than one role.
  - Sign out calls `signOut({})` on the API, then `supabase.auth.signOut()`. A failed API sign-out still clears the local session.
  - Account deletion is **not** in this plan, because no API route exists. It is noted in the README.

- [ ] **Step 1: Write the failing tests.**
  - **Inbox list:** two fixture notifications render newest first, and the unread one shows the unread marker. An empty list shows the empty text.
  - **Inbox detail:** an unread item calls `markNotificationRead` once, including after a re-render.
  - **Account language:** switching to English calls `patchPreferences({language:'en', expected_version: me.account_version})` and then `reloadApp` when `I18nManager.isRTL` is true.
  - **Account sign-out:** when the API rejects with `ApiNetworkError`, `supabase.auth.signOut` is still called.
  - **Account role chips:** they show only with two or more roles. Tapping `trainer` stores the role and the gate re-evaluates.
- [ ] **Step 2: Confirm they fail.** Command: `pnpm --filter @omni/mobile test tabs`. Expected: FAIL.
- [ ] **Step 3: Implement the tabs, inbox and Account.**
- [ ] **Step 4: Confirm they pass, then run the full app suite and typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(mobile): tabs, inbox and account (S-05, S-06)`.

### Task 8: Run on the emulator, then docs

This task needs the user's machine: Android Studio, an AVD and JDK, per `apps/mobile/README.md`. If they are not installed yet, finish the docs steps and leave the run steps checked off as "pending the user's setup".

**Files:**
- Create: `apps/mobile/e2e/sign-in.yaml`, a Maestro flow kept for later runs.
- Modify:
  - `docs/STATUS.md`
  - `docs/WORKLOG.md`
  - `docs/FRONTEND_PLAN.md`: replace the "no final component stack" line with D194.
  - `docs/ARCHITECTURE.md`: the contract row (D195).
  - `docs/pilot/LAUNCH_READINESS.md`: a gate listing what the store build still needs, namely the final app IDs, Google OAuth client, Firebase for push, passkey domain files and iOS build path.
  - `FILE_MANIFEST.json`

- [ ] **Step 1: Start the local stack.**
  - `npx supabase start`, then `npx supabase db reset`.
  - Seed one synthetic branch with the pilot branch id. Register the staff phone `+972500009999` for one synthetic trainer, using the existing seed or the test-support SQL helpers.
  - Start the API with `VERIFY_MODE=supabase` and `pnpm --filter @omni/api exec tsx src/dev.ts`. It listens on 8787.
- [ ] **Step 2: Check the local SMS path.**
  - Call `POST /auth/phone-challenges` for `+972500009999` with a fresh local user's token.
  - Expected: 2xx, and verify with `123456` succeeds.
  - If GoTrue refuses the phone change because no SMS provider is configured, enable `[auth.sms.twilio]` in `supabase/config.toml` with `enabled = true` and placeholder `env(...)` values. Test-OTP numbers never reach the provider. Record that change in WORKLOG.
- [ ] **Step 3: Build and install the app.** Command: `cd apps/mobile && npx expo run:android`, with `.env.local` pointing at `http://10.0.2.2:54321` and `http://10.0.2.2:8787`. Expected: the app opens in Hebrew RTL.
- [ ] **Step 4: Walk the journey by hand.**
  - Sign up, choose a form of address, enter phone `050-000-9999` and code `123456`, then land on the pending screen.
  - Register the phone as staff (SQL helper), then "check again".
  - The staff step-up follows, using code `123456`, and then the tabs appear.
  - Switch to English, confirm the app reloads LTR, then sign out.
  - Save a screenshot of each screen to the scratchpad, not the repo.
- [ ] **Step 5: Update the docs and refresh FILE_MANIFEST.json.** Add new files at their sorted position, and refresh the changed ones from the index blobs.
- [ ] **Step 6: Run the full gate.**
  - Typecheck covers every tsconfig, including the three packages and `apps/mobile`.
  - Then run `vitest --project domain|db|api` and `pnpm test:app`.
  - Expected: all pass, with the counts quoted in WORKLOG.
- [ ] **Step 7: Commit.** Message: `docs: mobile foundation (plan 9) status, decisions and readiness`.
