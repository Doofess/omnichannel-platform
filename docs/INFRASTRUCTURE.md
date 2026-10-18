# Infrastructure options — October 11, 2026

Status: planning recommendation for human review. User priority: **reliability first; budget is flexible**. No cloud projects or paid plans have been created. Current first pilot is individual appointments and time/action phone notifications on Android/iOS plus staff-only Windows Electron (D145; web target revised by D146). Classes/shifts/hours/broadcast UI and QR entry/promotions are outside that pilot. Login follows D091–D095: Google or email/password signup (verification/reset email), Apple after SDK setup, then one-time six-digit SMS for every user and admission by staff-pre-registered verified phone (D091–D095); magic links are dropped, with optional passkeys; see pilot/AUTHENTICATION.md. SMS delivery/provider/cost research is now a pilot dependency for that added path. D117 selects Twilio Verify via Supabase's native adapter as the SMS planning route, with 019/Inforu quotes in parallel and the Send SMS hook as switch path. Full auth/native/passkey fit is not proven.

## Options and recommendation

| Approach | Fit | Trade-off | Recommendation |
|---|---|---|---|
| Next.js on Vercel + managed Supabase PostgreSQL/Auth/Storage; Expo mobile + pilot-only Windows Electron | Matches the existing proposal, relational booking rules, and shared TypeScript contracts | Two main hosting providers, pooled database connections, explicit recovery/monitoring setup | Preferred starting point |
| Next.js with a separately hosted Node container API + managed PostgreSQL/Auth | Useful if a gate vendor requires persistent connections, dedicated networking, or a background connector service | Adds deployment, worker, networking, and operational work before the vendor need is known | Keep as a specific fallback after supplier discovery |
| Managed container application + managed PostgreSQL with multi-AZ standby, such as AWS RDS | Appropriate if agreed availability objectives require database failover beyond restore-based recovery | More cloud/auth/storage/networking choices, operating work, and a separate cost estimate | Evaluate if the pilot cannot tolerate the managed baseline's outage procedure |

This is an architectural assessment, not a claim that other platforms cannot scale or are unreliable. Firestore supports [transactions](https://firebase.google.com/docs/firestore/manage-data/transactions). PostgreSQL supports [range exclusion constraints](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT), which fit global provider overlap prevention directly.

Firebase remains a historically considered alternative; a document database would require a different interval-conflict/data design. [AWS RDS Multi-AZ](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZSingleStandby.html) provides a synchronous standby and failover, a materially different availability approach. No AWS deployment or quote is selected.

## Proposed deployment layout

| Environment | API host and clients | Database/auth | Data |
|---|---|---|---|
| Local development | Local Next.js API host; Expo and Windows Electron development | Local Supabase/PostgreSQL if available; setup chosen during implementation | Synthetic fixtures |
| Preview/staging | Protected API staging; release-like mobile/Electron builds | Separate Supabase staging project | Synthetic test users; never production credentials/data |
| Production pilot | Vercel Pro Node API host without member UI (D146) | Supabase Pro production project | Real data only after operational acceptance |

Start with one production API/database region pair. **Frankfurt** (`eu-central-1` for Supabase and `fra1` for Vercel) is a proposed candidate, not a selected region or a measured latency claim. Test from the Israeli pilot branch and review hosting contracts before provisioning. Supabase lists [available regions](https://supabase.com/docs/guides/platform/regions), and Vercel lists [function regions](https://vercel.com/docs/regions). Keep branch schedules in `Asia/Jerusalem`, independently of hosting location.

Use the pooled transaction connection for serverless API requests, short SQL transactions, a small application-side pool, and driver settings compatible with the pooler. Migration connections are a separate operational path. Supabase documents [connection methods and prepared-statement limitations](https://supabase.com/docs/guides/database/connecting-to-postgres). Complete a synthetic transaction/authorization proof before choosing between server-managed Drizzle transactions and narrowly scoped SQL functions; neither path may silently bypass tenant permissions.

Maintain a transactional outbox in PostgreSQL. Timed/action phone notifications are now required. Propose a bounded retrying dispatcher for durable domain events and reminder jobs; pilot channels/timing/recipients follow D108–D112/D124–D127 (push plus inbox, 24 h/2 h reminders, overnight hold with drop at/after appointment start, trainer reassignment notices to both trainers, Wednesday 18:00 pre-lock reminder and Friday 12:00 publication in Asia/Jerusalem); operational expiry/retries remain open. Decide scheduler/worker tooling later; commit the booking before attempting delivery and keep handlers idempotent. No initial Redis, Kubernetes, microservices, or per-branch server is justified by the currently known requirements.

## Reliability proposal

- Prefer paid production database hosting with **seven-day PITR**, plus an isolated restore drill before pilot launch. PITR requires at least Small compute and replaces daily backups. Database backups do not restore uploaded Storage objects. [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).
- Proposed recovery targets to discuss: lose no more than five minutes of committed booking data, and restore core booking within four hours. These are product targets to validate through drills, not provider guarantees. Define gate behavior separately; vendor connectivity and eligibility freshness affect entry availability.
- If private photos are introduced, plan and test separate object backup/restoration. Neither a database metadata restore nor PITR alone recovers deleted files.
- Promotion images also need object recovery if uploaded media is used. Define this before publishing content, not only when customer photos are introduced.
- Recovery is not continuous availability: the proposed Supabase project has one primary region. Vercel's default function region must be explicitly changed to match the selected database region; automatic function-region failover is an Enterprise feature. Do not promise API/database failover from Pro CDN resiliency. [Vercel region documentation](https://vercel.com/docs/regions).
- Add external health checks, error reporting, database-connection/conflict metrics, outbox-age alarms, and a named human incident owner. Provider logs alone are not the complete audit trail.
- D091 drops magic links; email/password verification/reset still needs a real production-capable SMTP sender before real pilot use; Supabase's default sender is for testing rather than production delivery. [Supabase SMTP guidance](https://supabase.com/docs/guides/auth/auth-smtp).
- Separate production secrets from preview/staging; restrict migration credentials; protect staff/administrative access; enforce tenant/branch permissions and test QR replay/expiry. Neither a paid plan nor a vendor certification replaces application controls.
- Record deploy and database migration rollback/recovery procedures. A frontend rollback must remain compatible with the migrated schema and supported mobile and Electron client versions.

## Current base-cost calculation

Official pages checked October 11, 2026. USD, before taxes, usage overages, and optional integrations. Estimate assumes one human Vercel developer seat; Claude and Codex are tools operating on the project, not automatically two additional paid developer accounts.

| Component | Monthly base estimate | Source / assumption |
|---|---:|---|
| Vercel Pro | $20 | One developer; metered usage can add cost: [pricing](https://vercel.com/pricing) |
| Supabase Pro organization + production Small compute | $30 | $25 plan + $15 Small - $10 shared compute credit: [pricing](https://supabase.com/pricing) |
| Production seven-day PITR | About $100 | Add-on: [backup pricing](https://supabase.com/docs/guides/platform/backups) |
| Separate staging Micro compute | About $10 | Additional project compute; shared credit already allocated above: [pricing](https://supabase.com/pricing) |
| **Core hosting/database/recovery** | **About $160** | Arithmetic estimate, not a capped invoice |

Without PITR, one production Micro plus one staging Micro and Vercel Pro would be about $55/month, but daily backups permit substantially more data loss. That is a comparison, not the reliability-first recommendation. Supabase Free projects can pause after inactivity; production should not depend on that tier. [Supabase pricing](https://supabase.com/pricing). Vercel Hobby is limited to personal non-commercial use. [Plan documentation](https://vercel.com/docs/plans/hobby).

Allow additional budget for selected SMTP, monitoring, domain registration, object backups, Expo build/distribution needs, app-store accounts, and gate supplier licensing/installation/support. SMTP/monitoring and other remaining suppliers/costs are not selected or quoted; D117 settles the initial SMS route, with tariffs still to validate. SMS/WhatsApp, development labor, payments, taxes, and any existing gym system fees are excluded from this core estimate. SMS is nevertheless a current Google/SMS pilot dependency, so the estimate is incomplete for the required login scope until Twilio/Israeli comparison quotes and whole-branch/public-signup usage assumptions are validated. Do not claim a fixed total until those choices and actual traffic are known.

## Open before provisioning

Approve stack and region after reviewing the design; use the user's own business for Apple Developer, Google Play, Supabase, SMS and domain accounts (D120), and name operational administrators/incident owners; confirm recovery targets and whole-branch/public-signup traffic; specify remaining admission/linking mechanics and field-level grants under D090–D098; select email and notification tooling, validate the D117 Twilio-first native route and obtain 019/Inforu quotes with Send SMS hook switch planning; validate bound Google/phone/passkey native fit and a stable domain; keep class membership source and gate protocol for their later phases; review provider access, staging isolation, and operational spend controls. Recheck current provider terms before purchasing.

## Public whole-branch launch and import planning — D118–D121

Plan capacity/onboarding for all Landmark TLV staff and members with packages from day one; public App Store and Google Play distribution plus staff-only Windows Electron are confirmed (D145); earlier public web distribution is revised by D146. The user's business owns the accounts/domain; the gym is a customer. This does not select a domain name, buy a service or establish legal processing roles. [Launch readiness](pilot/LAUNCH_READINESS.md) tracks release/operations blockers and evidence still required.

D121 requires prelaunch export/template import and validation of members, E.164 phones, remaining workouts, expiry and assigned trainers, then manual staff fixes. Proposed operational safeguards: synthetic rehearsal, protected upload storage with bounded retention, scoped importer/confirmation, validation report and count reconciliation, repeat-import handling and recovery evidence. Exact importer authority, merge/atomicity/rollback, cutover/freeze and retention remain open. No live import, cloud account or provisioning performed. Expiry preserves booked sessions and trainer visibility of expired packages (D128); member-overlap warn-and-confirm does not relax global provider constraints (D123).

D145 adds a pilot-only Windows Electron client in its own monorepo folder such as apps/desktop, sharing booking domain, API client and Hebrew strings. Plan Windows signing certificate custody, installer distribution, a controlled auto-update channel, version compatibility and recovery; vendor/tool/hosting details and costs remain unselected. D146 removes public member web UI hosting, not the API or required policy/support/deletion resources. No purchase or provisioning authorized.
