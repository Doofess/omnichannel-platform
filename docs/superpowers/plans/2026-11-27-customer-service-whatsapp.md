# Customer-service WhatsApp (S18, D531) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The branch page's customer-service button opens a WhatsApp chat with the customer-service number instead of the dialler, the branch's own WhatsApp button names the branch, and members get a customer-service row in the phone's side menu; first, PR #217's three deferred round-5 fixes.

**Architecture:** The server builds the chat link: `BranchPhone` gains `whatsapp_url` beside `tel_url`, from the existing `whatsappUrl()`, so neither client builds links. Android swaps the Secondary call button for the existing green `WhatsAppButton` and adds one menu row reading the shell's retained branch model; Windows swaps the phone row for the existing green `WhatsAppLink` and keeps Copy. No migration.

**Tech Stack:** Zod + OpenAPI 3.1 (`packages/api-contract`), Hono (`apps/api`), Kotlin/Compose/Robolectric (`apps/android`), React DOM/Vitest (`apps/desktop`).

**Spec:** the user's answers of 2026-11-27 (below) and `docs/research/SLICE_2_UX_RESEARCH.md` section "S18" (in the main checkout, untracked), with `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (how slice 2 is worked).

## The user's answers (2026-11-27, AskUserQuestion)

- Tapping customer service: "WhatsApp chat only (Recommended)": WhatsApp green with the logo, opens a chat with the customer-service number, words and number stay, no call. Windows: the phone row becomes the same green link and Copy stays.
- Start word: "No, an empty chat (Recommended)": nothing prefilled.
- Branch label: "Name the branch (Recommended)": the branch's own button reads "שליחת הודעה לסניף" / "Message the branch" (existing key `appointments.messageBranch`), same on Windows.
- Side menu: "Yes, for members (Recommended)": a row with WhatsApp's logo and "שירות לקוחות" under Branch and Settings, only while the acting role is member; phone only (Windows has no side menu).

## Global Constraints

- Every change is made in both apps where the screen exists (D431); the menu row is phone only, and the handoff says so.
- Every button that opens WhatsApp is WhatsApp green with the official logo, unchanged (D460). The menu row is a menu item, not a button: it carries the same logo file (`R.drawable.brand_whatsapp`) as its icon.
- No prefilled text and no personal data in any WhatsApp link (`docs/BRANCH_INFORMATION.md`); the link is `https://wa.me/<digits>` from `whatsappUrl()`.
- A link that is not `https://` is not shown (Android `isHttps`), as the other branch buttons do.
- No new string key. `branch.contactWhatsApp` loses its last users and is removed from both catalogs (parity kept), then `strings:kotlin` regenerates `K`.
- Generated files are never edited: after the contract change run `npx -y pnpm@12.4.1 openapi:generate` and `npx -y pnpm@12.4.1 openapi:kotlin`; after a catalog change `npx -y pnpm@12.4.1 strings:kotlin`.
- Load the `frontend-design` skill before the Windows layout change; yellow is never text on white.
- Tests fail first: each new or changed test is run on the old code and its failure quoted before the fix.
- Never edit with `sed -i` (CRLF files on this machine); no `git stash`; one plain git command per call.

## Review Focus

1. No customer-service number on the branch: no green button on either app, and no menu row (tests in Tasks 3 and 4).
2. A customer-service link that is not https: no button and no row (tests in Tasks 3 and 4).
3. A person who is both staff and a member, acting as staff: no menu row, since visibility follows the acting role (D380) (test in Task 4).
4. The member's menu while the branch read is out or failed: Branch and Settings work and no row shows, with no error (test in Task 4).
5. Hebrew RTL: the number stays an isolated LTR run inside the green button (`isolate(formatPhone(e164))` on Android, `<bdi dir="ltr">` on Windows) (assertions in Task 3).

---

### Task 1: PR #217's deferred round-5 fixes

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/activity/ActivityModel.kt:225`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/member/MemberAppointmentsViewModel.kt:45,148`
- Modify: `apps/desktop/src/renderer/activity/ActivityPage.tsx` (`load`, `more`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/activity/ActivityModelTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/member/MemberAppointmentsViewModelTest.kt:40,78`, `apps/desktop/test/renderer/activity.test.tsx`

**Interfaces:** none across tasks.

- [ ] **Step 1: Phone test** `Load more keeps a request whose id equals a held notice's id`: page 1 holds notice id `x`; the Load more page holds request id `x`; after `loadMore()` the list is `[notice x, request x]` (types and ids).
- [ ] **Step 2: Windows test** `a reload that began before a Load more landed reads again as deep as the list then is`: 30 rows held; a plain reload (window focus) is held; Load more lands (60 rows); the held reload lands with its 30; the page then shows 60 rows, and the last request asked `limit` 60 from the top.
- [ ] **Step 3: Run both on the current code**: phone fails (one row), Windows fails (30 rows). Quote each.
- [ ] **Step 4: Phone fix**: in `read()`'s Load more branch compare type and id: `s.items.none { it.type == n.type && it.id == n.id }`.
- [ ] **Step 5: Windows fix**: a ref `extended`, bumped in `more()` when it applies its page. `load` notes it at the start; when its rows land and `extended` changed, it applies nothing and calls `void load(false)` again (which takes the current depth). Comment over `load` says so.
- [ ] **Step 6: Dead field**: remove `MemberAppointmentsState.trainerName` and its assignment; the two tests assert `vm.state.value.member?.bookingTrainerName()` (`"Noa"`, then null). Update the KDoc over the state class if it names the field.
- [ ] **Step 7: Run** `apps/android/gradlew -p apps/android testDebugUnitTest --tests 'dev.omni.pilot.activity.*' --tests 'dev.omni.pilot.appointments.member.*'` and `npx -y pnpm@12.4.1 --dir apps/desktop exec vitest run test/renderer/activity.test.tsx`: all pass.

### Task 2: `BranchPhone.whatsapp_url` from the server

**Files:**
- Modify: `packages/api-contract/src/profiles.ts:182`
- Modify: `apps/api/src/branch-info/load.ts:157-158`
- Regenerate: `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/BranchInfoPhones{CustomerService,Whatsapp}.kt`
- Test: `apps/api/test/branch-info.test.ts:193`; fixtures `apps/android/app/src/test/kotlin/dev/omni/pilot/branch/BranchFixtures.kt:51`, `.../branch/edit/BranchEditFixtures.kt:52-53`, `apps/desktop/test/renderer/branch/branch.test.tsx:40`, `apps/desktop/test/renderer/branch/keepPictures.test.tsx:38`

**Interfaces:**
- Produces: `BranchPhone = z.object({ e164: z.string(), tel_url: z.string(), whatsapp_url: z.string() })`; Kotlin `BranchInfoPhonesCustomerService(e164, tel_url, whatsapp_url: String)` and the same for `BranchInfoPhonesWhatsapp`. The top-level `BranchInfo.whatsapp_url` stays.

- [ ] **Step 1: API test**: the branch read's `phones.customer_service` equals `{ e164: '+97235550101', tel_url: 'tel:+97235550101', whatsapp_url: 'https://wa.me/97235550101' }`, and `phones.whatsapp` has its own `whatsapp_url` the same way.
- [ ] **Step 2: Run it** (local Supabase up: `npx supabase status` first, never stop it) `npx -y pnpm@12.4.1 --dir apps/api exec vitest run test/branch-info.test.ts`: fails on the missing field.
- [ ] **Step 3: Contract and API**: add the field; `phone(e164)` returns `{ e164, tel_url: \`tel:${e164}\`, whatsapp_url: whatsappUrl(e164) }`.
- [ ] **Step 4: Regenerate** `openapi:generate`, `openapi:kotlin`; add `whatsapp_url` (`https://wa.me/<digits of e164>`) to the four fixtures.
- [ ] **Step 5: Run** the API test file, `npx -y pnpm@12.4.1 typecheck`, and `apps/android/gradlew -p apps/android compileDebugUnitTestKotlin`: all pass.

### Task 3: The branch page in both apps

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/branch/ContactButtons.kt:45-65`
- Modify: `apps/desktop/src/renderer/branch/ContactActions.tsx`
- Modify: `packages/strings/src/catalog.he.ts:194`, `catalog.en.ts:140` (remove `branch.contactWhatsApp`); regenerate `strings:kotlin`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/branch/BranchPageTest.kt:78-88`, `ContactButtonsTest.kt:80`, `apps/desktop/test/renderer/branch/branch.test.tsx`

**Interfaces:**
- Consumes: Task 2's `customer_service.whatsapp_url`.
- Produces: Android tag `branch-whatsapp-customer-service` (replaces `branch-call-customer-service`); Windows keeps `data-testid="phone-<e164>"` on the customer-service row.

- [ ] **Step 1: Android tests**: `branch-whatsapp-customer-service` is a WhatsApp button (`assertWhatsAppLogo`), its text is `"שירות לקוחות " + isolate(formatPhone(e164))`, a tap opens `https://wa.me/97239876543` through the recording links and never dials; `branch-whatsapp`'s text is `appointments.messageBranch`; the order list becomes `branch-whatsapp, branch-whatsapp-customer-service, branch-map-google, ...`; no customer-service number, or a non-https `whatsapp_url`, shows no `branch-whatsapp-customer-service`.
- [ ] **Step 2: Windows tests**: the customer-service row holds an anchor with class `btn-whatsapp` and `href` `https://wa.me/97235550101`, its text has the label and the number in `<bdi dir="ltr">`, and Copy still copies `+97235550101`; the branch link's text is `appointments.messageBranch`; no number shows no row.
- [ ] **Step 3: Run both on the current code**: they fail; quote each.
- [ ] **Step 4: Android**: the customer-service phone renders `WhatsAppButton("${str(K.BRANCH_CUSTOMER_SERVICE)} ${isolate(formatPhone(p.e164))}", onClick = { links.openOrNote(url) })` only when `isHttps(p.whatsapp_url)`; the branch button uses `K.APPOINTMENTS_MESSAGE_BRANCH`. Order unchanged. `dialOrNote` stays (the staff card dials). Update the composable's KDoc tags line.
- [ ] **Step 5: Windows** (load `frontend-design` first): the customer-service row is `WhatsAppLink` (label + `<bdi dir="ltr" className="ca-number">`) followed by `CopyButton`, inside `ca-row`; the branch link uses `t('appointments.messageBranch')`. Order unchanged (maps, customer service, branch). Update the comment over `ContactActions` (phones are no longer plain text).
- [ ] **Step 6: Strings**: remove `branch.contactWhatsApp` from both catalogs, run `strings:kotlin`.
- [ ] **Step 7: Run** `apps/android/gradlew -p apps/android testDebugUnitTest --tests 'dev.omni.pilot.branch.*'`, `npx -y pnpm@12.4.1 --dir apps/desktop exec vitest run test/renderer/branch`, `npx -y pnpm@12.4.1 --dir packages/strings test`: all pass.

### Task 4: The member's customer-service row in the phone's side menu

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/SideMenu.kt` (`SideMenuSheet`, `MenuItem`)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Tabs.kt:620-650`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/shell/SideMenuTest.kt`

**Interfaces:**
- Consumes: Task 2's field; `services.retained("Home:branch") { services.branch() }` (`BranchModel.state`, `load()`); `services.external.openOrNote(url)`.
- Produces: `SideMenuSheet(..., onCustomerService: (() -> Unit)?)`: the row `shell-menu-customer-service` after Settings, only when non-null.

- [ ] **Step 1: Tests** (the `shell()` helper gains a branch answer with a customer-service phone and a recording `external`): a member's menu shows `shell-menu-customer-service` after `shell-menu-settings`, with the text `שירות לקוחות` and the WhatsApp logo (`button-logo` tag or the same logo check), and a tap opens `https://wa.me/97239876543` and closes the menu; a staff acting role (also a member) shows no row; no customer-service number, a non-https link, or a failed branch read shows no row while Branch and Settings still work.
- [ ] **Step 2: Run on the current code**: the row tests fail; quote one.
- [ ] **Step 3: `SideMenuSheet`** takes `onCustomerService: (() -> Unit)?`; `MenuItem` takes either the `ImageVector` or a logo painter (24 dp, `contentDescription = null`). KDoc lists the new tag.
- [ ] **Step 4: `Tabs.kt`**: when `role == ActingRole.member`, read the retained branch model; `LaunchedEffect(menuOpen) { if (menuOpen) model.load() }`; the url is `(state as? BranchState.Ready)?.info?.phones?.customer_service?.whatsapp_url?.takeIf(::isHttps)`; `onCustomerService = url?.let { { shellScope.launch { drawer.close() }; services.external.openOrNote(it) } }`.
- [ ] **Step 5: Run** `apps/android/gradlew -p apps/android testDebugUnitTest --tests 'dev.omni.pilot.shell.*'`: all pass.

### Task 5: Docs, full checks, PR

**Files:** `docs/DECISIONS.md` (row D531 revising D411's call-button sentence, and an implementation note "Customer service (S18; D531)"), `docs/FRONTEND_PLAN.md` (branch page contact, phone navigation's menu), `docs/BRANCH_INFORMATION.md` (customer service is a WhatsApp chat; the owner confirms once that the number has an active WhatsApp account), `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (row S18), `docs/STATUS.md`, `docs/WORKLOG.md`.

- [ ] **Step 1: Docs** with a byte-preserving Python script (keep line endings).
- [ ] **Step 2: Full checks**: `npx -y pnpm@12.4.1 typecheck`, `test:hooks`, `test`, `test:desktop`, `test:db`, `test:api`, `bash scripts/android-gate.sh`; quote the counts.
- [ ] **Step 3: Commit, manifest, push, PR**, then the `pre-merge-review` skill.
