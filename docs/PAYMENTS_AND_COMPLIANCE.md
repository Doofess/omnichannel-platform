# Future payments and compliance planning

Sources: M013–M016, especially user choice M015 and assistant technical sketch M016. Payments are deferred from the current booking MVP. This document preserves historical planning; it does not certify compliance or provide a newly verified legal determination. For exact historical legal wording, see M014/M016 in `history/original-chat.md`.

## User's chosen direction

The POS controls an **external EMV terminal**. The terminal/provider handles card/NFC/PIN interaction, cryptography, and actual card processing; the backend records and orchestrates business payment state. Direct EMV terminal software/kernel development was discussed as an alternative and was not selected.

Proposed logical flow:

```text
Reception POS
  → central payment orchestrator (authorization/intents/idempotency/audit)
  → provider adapter (cloud API or authenticated local connector)
  → certified external terminal → provider/acquirer/SHVA infrastructure
  → verified result → finalize sale or activate membership → receipt workflow
```

No raw PAN, CVV, PIN, track data, or EMV cryptograms enter ordinary application APIs, logs, or database records. Proposed persisted data includes provider references/tokens, limited allowed card metadata, billing agreements, payment status/history, and append-only sanitized payment events.

## Sale workflow preserved from M016

1. Employee scans a barcode or selects a membership.
2. Create an immutable-priced sale and payment attempt.
3. Check employee/branch authorization, merchant configuration, and terminal assignment.
4. Send a unique idempotent payment request through the adapter.
5. Terminal requests permitted card interaction and the provider processes it.
6. Verify and persist the returned status/reference.
7. Finalize the sale/activate membership and trigger receipt generation.

**A timeout is not a decline.** Query/reconcile the existing attempt before attempting another charge. A browser crash, network failure after authorization, or duplicate click must not lead to a duplicate charge. The proposed interface is in `API.md`; unknown-transaction recovery without a received provider ID still needs provider-specific design.

## Integration choices still open

Cloud-connected terminals can be reached through a provider cloud API without a branch server. LAN/USB terminals may need a lightweight reception-PC connector. Proposed connector controls include outbound authenticated connections, enrolled devices, command expiry, heartbeats, and per-terminal permissions. Do not accept arbitrary local addresses or cross-branch terminal commands. Offline card authorization must not be assumed.

No provider/acquirer, model/configuration, SDK, merchant ID, or connection method was chosen. A visible default choice for “existing terminals/provider” was not a captured user submission. Ask the actual chain for its current hardware/acquiring arrangement when that phase begins.

## Recurring billing

Keep card-present terminal charging and recurring membership billing as distinct flows sharing payment records/reconciliation. Verify whether a terminal transaction can produce a permitted reusable provider token. The first terminal transaction alone does not establish a recurring billing agreement. Preserve customer agreement and cancellation terms; refunds/cancellations/partial refunds depend on provider support and settlement state.

## Historical compliance topics to resolve with implementation-specific evidence

The prior discussion covered PCI DSS scope; tokenization without assuming zero PCI obligations; SHVA/ASHRAIT compatibility; certified terminal model/configuration and acquirer integration tests; contact/contactless and end-to-end certification; approved acquiring agreement, merchant IDs and settlement; Israeli privacy/security obligations; controller/processor contractual roles; and accounting/invoicing requirements.

M014 also discussed direct EMV development's possible EMV levels 1/2/3, PCI PTS, PCI Secure Software, and certification implications, as background for the alternative the user did not choose. Do not impose all of those obligations automatically on an external-terminal POS integration.

Historical privacy discussion specifically mentioned Privacy Protection Law, Information Security Regulations, Amendment 13 with its stated effective date, database registration/notification conditions, potentially sensitive health/biometric data, and possible privacy-officer duties. Those legal details remain in the verbatim archive; their exact applicability must be reviewed for the real business/data/processes rather than inferred from the handoff.

Proposed operational controls: documented purposes/data categories; individual staff authentication; role/branch/field permissions; appropriate access/change audits; retention/deletion, backups, incident response and access reviews; hosting/provider data-processing agreements; careful treatment of health information and biometrics.

M016 recommended an existing Israeli invoicing provider initially. A terminal slip and tax receipt/invoice were treated as distinct documents. The earlier answer raised computerized accounting software registration and uniform-file export requirements; assess applicability before implementing an accounting engine. No invoicing provider was selected.

## Historical references captured as links

- [SHVA — EMV certification](https://www.shva.co.il/%D7%AA%D7%A7%D7%9F-emv/)
- [SHVA — ASHRAIT payment system](https://www.shva.co.il/%D7%90%D7%A9%D7%A8%D7%90%D7%99%D7%AA/)
- [SHVA — ASHRAIT PC specification referenced in the original answer](https://www.shva.co.il/wp-content/uploads/2024/12/mefizim-EMV-16.29.pdf)

These links were captured from the original answer, not newly reviewed for freshness. Citation popovers naming PCI SSC, Bank of Israel, Privacy Protection Authority, and Tax Authority were visible as labels, but their hidden target details were not all available in the captured message HTML.

## Future payment test baseline from M016

Approved/declined payments; terminal disconnected before payment; network failure after authorization; duplicate clicks/retries; POS/browser crash; cancellation before settlement versus refund afterward; supported partial refunds; end-of-day settlement mismatch; unauthorized refunds; another branch's terminal control; recurring billing failures/retries; receipt generation failure after successful payment.

Historical production prerequisites also included written PCI scope confirmation with provider/acquirer or assessor, applicable integration approvals, and review of privacy/invoicing obligations. A PCI-validated P2PE solution was discussed as a possible scope reducer only when actual deployment conditions qualify.
