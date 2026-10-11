# Future platform evidence and demonstration plan

Planning proposals, October 11, 2026. No vendor contacted and no live data supplied. Use synthetic records. This evaluates future CRM/membership/POS choices; it is not pilot acceptance scope or build authorization.

## Evidence ladder

Record each capability as: marketing claim, operational help documented, API contract documented, demonstrated with synthetic scenarios, independently validated, or contractually committed. Record date, region, plan/version, limits, source, owner and unresolved issues. An integration logo cannot skip these steps. Keep “not publicly verified” separate from “unsupported.”

## Demonstration script

| Scenario | Evidence to request | Failure to look for |
|---|---|---|
| Hebrew phone and desktop | RTL names, long service titles, mixed email/phone/time, larger text and screen reader | Mirrored controls with broken reading order, hidden labels, phone workflow requiring desktop |
| Person changes phone/email | Same member history and stable external mapping; controlled identity recovery | Duplicate profile, reassigned/recycled phone gaining old member access |
| Inactive member logs in | Account/rejoin permitted, explicitly restricted entitlements; independent staff rights | Account deletion or global lockout standing in for membership lapse |
| Freeze and future start/end | Dated membership rights, future bookings, audit and manual exception | All rights reduced to one boolean; unapproved automatic booking cancellation |
| Payment failed then recovered | Distinct invoice/payment/settlement status, retry and grace rules | Duplicate debit, premature gate ban, silent reversal, unexplained fees |
| Cross-branch member and provider | Shared member identity, allowed service/branch rights, scoped edits | Chain access leaking between unrelated tenants; reception read treated as edit |
| Booking move race | Two employees compete; original booking survives failure; event history | Double booking, partial update or notification for rejected change |
| Disable staff/provider | Integration credentials and future booking reassignment behavior | Orphaned bookings, permissions persisting or unrelated member access revoked |
| Missed/duplicate/reordered events | Signature, event IDs, retries, source-version handling and reconciliation | Stale active status, repeated side effects or endless blind retries |
| Gate network outage | Supplier-approved cache/revocation behavior, logs and reconnect reconciliation | Offline QR generation presented as proof of offline door authorization |
| POS sale/refund | External certified terminal, refunds/voids/stock/receipt linkage, reconciliation | Stock/payment divergence, raw card data in normal app logs or storage |
| Export and leave | Stable IDs, member/lead/staff/contracts/history/future bookings/files, documented omissions | CSV containing names only; no files/mandates; unexpected exit charges |
| Restore | Database plus attachments/configuration; measured restore with downtime/data-loss scope | Database backup advertised as full recoverability |
| Israel communication | Real +972 routing, sender, consent, delivery diagnostics, Hebrew segment costs | AU/US bundles applied as Israeli cost or support proof |
| Support incident | Timezone/holiday coverage, escalation owner and contractual targets | Sales response time substituted for incident resolution |

Payment migration must stay between authorized processors through their secure processes. Do not collect real card data or copy a competitor's suggested manual recovery into this repository.

## Compare total cost, not subscription headlines

Collect dated written quotes for the same branch/member/staff counts. Separate base subscription, capacity bands, branch fees, staff/member branded listings, API/webhooks, messaging, payment processing/platform/FX fees, terminals/readers/install, accounting integrations, migration/training, support and exit/export fees. Record local operating currency and taxes without inventing conversion rates or Israeli tariffs. Evaluate a normal month, peak signup month and outage/recovery month.

## Proposed scoring, for review

Pass/fail gates first: verified Israeli operations; useful data exit; necessary API scope; role/tenant separation; required Hebrew/mobile workflows; acceptable recovery/support; actual supplier/terminal compatibility. Do not let a high feature count compensate for a failed gate.

Suggested weights only: domain fit 20%, member/staff usability and Hebrew 20%, integration/data control 20%, reliability/recovery 20%, Israel operational fit 10%, five-year total operating cost/support 10%. Score only against evidence; unknown remains unknown. Confidence and missing evidence belong beside the score. No vendor is scored or recommended for purchase in this report.

## Human research before selection

Interview reception, trainer/consultant, sales representative, branch manager, member, finance and current system administrator. Observe actual processes and exceptions with consent and synthetic/redacted notes. Identify today's membership source and gate supplier; list duplicate entry and failure workarounds. Validate the same scenarios against proposed screens. Success criteria and timing targets need baseline measurements, not competitor retention claims.

Immediate pilot work remains appointment wireframes, auth/recovery states, appointment rules and notification policies. Broader CRM/POS decisions stay in the future backlog until separately requested and implementation readiness is explicit.
