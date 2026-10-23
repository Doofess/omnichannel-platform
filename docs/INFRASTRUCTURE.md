# Pilot infrastructure — October 19, 2026

Status: Supabase + Vercel Frankfurt is selected for the pilot (D158). Building is authorized under subsystem plans starting with the monorepo scaffold, booking domain and PostgreSQL schema/invariants tested locally (D155); code lives in this repository (D156). Cloud account provisioning and purchasing remain unauthorized. User priority: **reliability first; budget is flexible**. On October 21, 2026 the user created a free staging environment (see [Staging environment](#staging-environment--october-21-2026)); no production project or paid plan exists. Current first pilot is individual appointments and time/action phone notifications on Android/iOS plus staff-only Windows Electron (D145; web target revised by D146). Classes/shifts/hours/broadcast UI and QR entry/promotions are outside that pilot. Login follows D091–D095: Google or email/password signup (verification/reset email), Apple after SDK setup, then one-time six-digit SMS for every user and admission by staff-pre-registered verified phone (D091–D095); magic links are dropped, with optional passkeys; see pilot/AUTHENTICATION.md. SMS delivery/provider/cost research is now a pilot dependency for that added path. D117 selects Twilio Verify as the SMS planning route, with 019/Inforu quotes in parallel (D197: the API calls Twilio Verify directly; Supabase sends no SMS; another supplier is a new `SmsVerifyClient` implementation). Full auth/native/passkey fit is not proven.

## Options and selection

| Approach | Fit | Trade-off | Recommendation |
|---|---|---|---|
| Next.js on Vercel + managed Supabase PostgreSQL/Auth/Storage; Expo mobile + pilot-only Windows Electron | Matches the existing proposal, relational booking rules, and shared TypeScript contracts | Two main hosting providers, pooled database connections, explicit recovery/monitoring setup | Selected: Supabase eu-central-1 + Vercel fra1 (D158) |
| Next.js with a separately hosted Node container API + managed PostgreSQL/Auth | Useful if a gate vendor requires persistent connections, dedicated networking, or a background connector service | Adds deployment, worker, networking, and operational work before the vendor need is known | Keep as a specific fallback after supplier discovery |
| Managed container application + managed PostgreSQL with multi-AZ standby, such as AWS RDS | Appropriate if agreed availability objectives require database failover beyond restore-based recovery | More cloud/auth/storage/networking choices, operating work, and a separate cost estimate | Evaluate if the pilot cannot tolerate the managed baseline's outage procedure |

This is an architectural assessment, not a claim that other platforms cannot scale or are unreliable. Firestore supports [transactions](https://firebase.google.com/docs/firestore/manage-data/transactions). PostgreSQL supports [range exclusion constraints](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT), which fit global provider overlap prevention directly.

Firebase remains a historically considered alternative; a document database would require a different interval-conflict/data design. [AWS RDS Multi-AZ](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZSingleStandby.html) provides a synchronous standby and failover, a materially different availability approach. AWS il-central-1 plain RDS PostgreSQL is the conditional residency fallback (D158); no AWS deployment or quote is selected.

### AWS comparison, October 19, 2026

The AWS Free plan for new accounts is credit-based: $100 initially plus up to $100 earned through activities. It ends after six months or credit exhaustion, whichever comes first; the account closes unless upgraded to Paid. It is not an ongoing free production tier. [AWS Free plan](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html).

Comparison estimates, not quotes: lean plain RDS PostgreSQL in il-central-1 about $35–50/month; about $100–130/month with Fargate/ALB/Multi-AZ. AWS advantages are Israel residency, included RDS PITR through configured automated backups, and EventBridge Scheduler support for IANA timezones; drawbacks are greater operations burden and unproven Cognito fit for the required authentication flow. [RDS recovery](https://docs.aws.amazon.com/AmazonRDS/latest/gettingstartedguide/managing-backup-restore.html), [Scheduler timezones](https://docs.aws.amazon.com/scheduler/latest/UserGuide/schedule-types.html). App Runner is closed to new customers, so it is not a new-account hosting option in this comparison. [AWS availability change](https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html).

Supabase + Vercel Frankfurt remains selected; AWS il-central-1 plain RDS PostgreSQL, not Aurora, is the fallback only if Israeli counsel requires in-country residency (D158). Amendment 13 has been in force since 2025-08-14; that fact alone does not establish a blanket local-residency requirement. [PPA Amendment 13 guidance](https://www.gov.il/he/pages/tikun13_qa?chapterIndex=6). No resources are provisioned or purchased.

## Selected deployment layout (D158–D159)

| Environment | API host and clients | Database/auth | Data |
|---|---|---|---|
| Local development | Local Next.js API host; Expo and Windows Electron development | Supabase CLI local stack in Docker; roles, Auth schema and migrations match production (D159) | Synthetic fixtures; automated database tests use no cloud resources (D159) |
| Preview/staging | Protected Vercel preview; release-like mobile/Electron builds | Separate Supabase Free project in Frankfurt (D158) | Synthetic test users; never production credentials/data |
| Production pilot | Vercel Pro Node API host without member UI (D146) | Supabase Pro Frankfurt production project with seven-day PITR (D158) | Real data only after operational acceptance |

Start with one production API/database region pair. **Frankfurt** (`eu-central-1` for Supabase and `fra1` for Vercel) is selected for staging and production (D158); this is not a measured latency claim. Test from the Israeli pilot branch and review hosting contracts before provisioning. Supabase lists [available regions](https://supabase.com/docs/guides/platform/regions), and Vercel lists [function regions](https://vercel.com/docs/regions). Keep branch schedules in `Asia/Jerusalem`, independently of hosting location.

Use the pooled transaction connection for serverless API requests, short SQL transactions, a small application-side pool, and driver settings compatible with the pooler. Migration connections are a separate operational path. Supabase documents [connection methods and prepared-statement limitations](https://supabase.com/docs/guides/database/connecting-to-postgres). Server-managed Drizzle transactions in the API run the TypeScript domain rules for multi-step writes (book, move, cancel with credit return); PostgreSQL constraints are the final guard, including provider-overlap exclusion, ledger checks and branch-hours containment (D157). Postgres functions are not the primary mechanism. Verify transaction rollback, concurrency and tenant permissions against the local Supabase CLI Docker stack (D159).

Maintain a transactional outbox in PostgreSQL. Timed/action phone notifications are now required. Propose a bounded retrying dispatcher for durable domain events and reminder jobs; pilot channels/timing/recipients follow D108–D112/D124–D127 (push plus inbox, 24 h/2 h reminders, overnight hold with drop at/after appointment start, trainer reassignment notices to both trainers, Wednesday 18:00 pre-lock reminder and Friday 12:00 publication in Asia/Jerusalem); operational expiry/retries remain open. Vercel cron is UTC-only, so use a frequent dispatcher that evaluates Asia/Jerusalem time in code, including DST; exact cadence and worker details belong in the notifications plan. [Vercel cron documentation](https://vercel.com/docs/cron-jobs). commit the booking before attempting delivery and keep handlers idempotent. No initial Redis, Kubernetes, microservices, or per-branch server is justified by the currently known requirements.

## Staging environment — October 21, 2026

The user created the staging cloud resources and directed this setup on October 21, 2026: recreate the first Supabase project (made in Tokyo) in Frankfurt, treat it as staging, and host the API on Vercel **Hobby for now** (an upgrade to Pro is needed before real members use it, since Hobby is limited to non-commercial use). No production project or paid plan exists.

| Part | Staging value |
|---|---|
| Supabase | Project `gymbro-staging`, ref `gjfthqplmcusedzpkcka`, `eu-central-1`, Free, Postgres 17.11; all migrations applied with `supabase db push`; JWT signing key ES256 |
| API | Vercel project `gymbro-api-staging` (root directory `apps/api`, Node 24.x, `fra1`), public at `https://gymbro-api-staging.vercel.app` (production target of the staging project; previews keep Vercel authentication) |
| Environment | `API_DATABASE_URL` (transaction pooler, port 6543, `app_api_authenticator.<ref>`, `sslmode=require`), `REQUEST_DIGEST_KEY`, `PUSH_TOKEN_KEY` as sensitive values; `SUPABASE_URL`, `VERIFY_MODE=disabled` (no SMS supplier yet; staging stays `disabled` until live SMS is authorized), `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` as sensitive values (needed only with `VERIFY_MODE=twilio`), `APPLE_ENABLED=false`; set for Preview and Production |
| Secrets | 1Password, Projects vault: the two login-role passwords and the database owner password in the GymBro Supabase note; the API keys in "GymBro staging - API keys". Never in Git |

**Deploy:** from the repo root, `vercel deploy --prod` (or without `--prod` for a protected preview). `.vercelignore` limits the upload to what the API build needs. `apps/api/vercel.json` runs `build-vercel.mjs`, which bundles `src/index.ts` with esbuild into `dist/index.js`: `@omni/booking-domain` exports TypeScript source, which Vercel's runtime cannot load, so workspace packages are inlined and npm dependencies stay external. Vercel offers Node 24 at most while the repo targets Node 26; code that needs a Node 25/26-only API would pass local tests and fail on Vercel.

**Database setup order:** `supabase link`, `db push`, then set the two login-role passwords as the owner (`ALTER ROLE … PASSWORD`). For production, set a pre-computed SCRAM verifier instead of a plaintext password, so the password cannot reach database logs.

**Verified on October 21, 2026:** Local and Remote migration lists match; 44 `app` tables, all with forced RLS; both login roles connect through the Frankfurt pooler, including the exact `API_DATABASE_URL` string; `GET /api/v1/auth/configuration` returns 200 and `GET /api/v1/me` without a token returns the API's 401 problem response, both from `fra1`. Not yet verified: a signed-in request (no staging user exists, and SMS is disabled). The worker does not run against staging yet ([WORKER_HOME_HOST.md](pilot/WORKER_HOME_HOST.md)).

## Reliability and recovery

- Production Supabase Pro + Vercel Pro with **seven-day PITR** is selected (D158); complete an isolated restore drill before pilot launch. PITR requires at least Small compute and replaces daily backups. Database backups do not restore uploaded Storage objects. [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).
- Proposed recovery targets to discuss: lose no more than five minutes of committed booking data, and restore core booking within four hours. These are product targets to validate through drills, not provider guarantees. Define gate behavior separately; vendor connectivity and eligibility freshness affect entry availability.
- If private photos are introduced, plan and test separate object backup/restoration. Neither a database metadata restore nor PITR alone recovers deleted files.
- Promotion images also need object recovery if uploaded media is used. Define this before publishing content, not only when customer photos are introduced.
- Recovery is not continuous availability: the selected Supabase project has one primary region (D158). Vercel's default function region must be explicitly changed to match the selected database region; automatic function-region failover is an Enterprise feature. Do not promise API/database failover from Pro CDN resiliency. [Vercel region documentation](https://vercel.com/docs/regions).
- Add external health checks, error reporting, database-connection/conflict metrics, outbox-age alarms, and a named human incident owner. Provider logs alone are not the complete audit trail.
- D091 drops magic links; email/password verification/reset still needs a real production-capable SMTP sender before real pilot use; Supabase's default sender is for testing rather than production delivery. [Supabase SMTP guidance](https://supabase.com/docs/guides/auth/auth-smtp).
- Separate production secrets from preview/staging; restrict migration credentials; protect staff/administrative access; enforce tenant/branch permissions and test QR replay/expiry. Neither a paid plan nor a vendor certification replaces application controls.
- Record deploy and database migration rollback/recovery procedures. A frontend rollback must remain compatible with the migrated schema and supported mobile and Electron client versions.

## Current base-cost calculation

Hosting estimate updated for D158 on October 19, 2026; recheck tariffs before any authorized purchase. USD, before taxes, usage overages, and optional integrations. Estimate assumes one human Vercel developer seat; Claude and Codex are tools operating on the project, not automatically two additional paid developer accounts.

| Component | Monthly base estimate | Source / assumption |
|---|---:|---|
| Vercel Pro | $20 | One developer; metered usage can add cost: [pricing](https://vercel.com/pricing) |
| Supabase Pro organization + production Small compute | $30 | $25 plan + $15 Small - $10 shared compute credit: [pricing](https://supabase.com/pricing) |
| Production seven-day PITR | About $100 | Add-on: [backup pricing](https://supabase.com/docs/guides/platform/backups) |
| Separate staging Free project | $0 | Selected staging tier (D158); keep-alive and no automatic backups: [production checklist](https://supabase.com/docs/guides/deployment/going-into-prod) |
| **Core hosting/database/recovery** | **About $150** | Arithmetic estimate, not a capped invoice |

Staging uses a Supabase Free project plus Vercel preview (D158). Plan a keep-alive because Free projects may pause after about seven days of low activity and have no automatic backups; use reproducible synthetic fixtures. Production uses Pro with seven-day PITR. [Supabase production checklist](https://supabase.com/docs/guides/deployment/going-into-prod). [Supabase pricing](https://supabase.com/pricing). Vercel Hobby is limited to personal non-commercial use. [Plan documentation](https://vercel.com/docs/plans/hobby).

Allow additional budget for selected SMTP, monitoring, domain registration, object backups, Expo build/distribution needs, app-store accounts, and gate supplier licensing/installation/support. SMTP/monitoring and other remaining suppliers/costs are not selected or quoted; D117 settles the initial SMS route, with tariffs still to validate. SMS/WhatsApp, development labor, payments, taxes, and any existing gym system fees are excluded from this core estimate. SMS is nevertheless a current Google/SMS pilot dependency, so the estimate is incomplete for the required login scope until Twilio/Israeli comparison quotes and whole-branch/public-signup usage assumptions are validated. Do not claim a fixed total until those choices and actual traffic are known.

Staff are prompted to register a passkey at first sign-in so SMS becomes the fallback; enrollment remains optional and D096 still requires SMS at every staff sign-in unless a registered passkey replaces it (D160). At about $0.22–0.26 per Israeli SMS (October 2026 list-price estimate), roughly 20 staff signing in daily without passkeys may cost about $110–260/month and exceed core hosting cost, depending on sign-in days, retries and frequency. These are planning estimates, not a supplier quote; Verify fees, international destinations, taxes and FX can add cost. [AWS End User Messaging pricing](https://aws.amazon.com/end-user-messaging/pricing/), [Twilio Israel SMS pricing](https://www.twilio.com/en-us/sms/pricing/il).

## Open before provisioning

D158 selects Supabase/Vercel Frankfurt; obtain separate cloud provisioning/purchase authorization before creating accounts/resources; use the user's own business for Apple Developer, Google Play, Supabase, SMS and domain accounts (D120), and name operational administrators/incident owners; confirm recovery targets and whole-branch/public-signup traffic; specify remaining admission/linking mechanics and field-level grants under D090–D098; select email and notification tooling, validate the D117 Twilio-first route (direct API calls, D197) and obtain 019/Inforu quotes; validate bound Google/phone/passkey native fit and a stable domain; keep class membership source and gate protocol for their later phases; review provider access, staging isolation, and operational spend controls. Recheck current provider terms before purchasing.

## Public whole-branch launch and import planning — D118–D121

Plan capacity/onboarding for all Landmark TLV staff and members with packages from day one; public App Store and Google Play distribution plus staff-only Windows Electron are confirmed (D145); earlier public web distribution is revised by D146. The user's business owns the accounts/domain; the gym is a customer. This does not select a domain name, buy a service or establish legal processing roles. [Launch readiness](pilot/LAUNCH_READINESS.md) tracks release/operations blockers and evidence still required.

D121 requires prelaunch export/template import and validation of members, E.164 phones, remaining workouts, expiry and assigned trainers, then manual staff fixes. Proposed operational safeguards: synthetic rehearsal, protected upload storage with bounded retention, scoped importer/confirmation, validation report and count reconciliation, repeat-import handling and recovery evidence. Exact importer authority, merge/atomicity/rollback, cutover/freeze and retention remain open. No live import, cloud account or provisioning performed. Expiry preserves booked sessions and trainer visibility of expired packages (D128); member-overlap warn-and-confirm does not relax global provider constraints (D123).

D145 adds a pilot-only Windows Electron client in its own monorepo folder such as apps/desktop, sharing booking domain, API client and Hebrew strings. Plan Windows signing certificate custody, installer distribution, a controlled auto-update channel, version compatibility and recovery; vendor/tool/hosting details and costs remain unselected. D146 removes public member web UI hosting, not the API or required policy/support/deletion resources. No purchase or provisioning authorized.
