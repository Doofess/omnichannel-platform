# WhatsApp verification codes: owner setup guide (D200)

**Status as of 2026-11-10 (read through Meta's WhatsApp Business Tools MCP; nothing was changed):** the Greentech portfolio is still not verified. The sender 053-356-3096 is registered on the Cloud API under Greentech's own WhatsApp account, and Meta lists it as ready to send. The developer app GymBro is connected and in development mode. No message template exists on any of the portfolio's accounts, so `gymbro_verify_code` (section 2) is still to create. The account has no payment method, and the app has no webhook callback and no account subscribed to it; the API only sends codes and receives no webhooks (section 4), so webhooks are not needed for the codes. Whether the app must leave development mode before codes reach members is UNVERIFIED; Meta's checklist ties publishing to webhook delivery. Still to do by the owner: the template, in WhatsApp Manager (the MCP cannot create authentication templates); the payment method; the system user's permanent token; then sections 4 and 5. **Status as of 2026-11-06: the owner has created a Meta developer account (user, 2026-11-06).** The business keeps two numbers apart: the branch phone that staff use to text members in the WhatsApp app, and a separate number only for the Cloud API, which becomes the sender of the codes (section 1, step 3). The rest of section 1 onward is still to do. On 2026-11-06 Meta's free **test number** ("Try it out" on the app's API Setup page) was set up: its temporary token, its phone number ID and a verified recipient (the owner's phone) are in 1Password, and one `hello_world` sent through Graph `v26.0` from this repository's PC was accepted (HTTP 200) after the recipient was on the allowed list. Our authentication template cannot be made there yet (see "Test number" below). **Status as of 2026-10-23: nothing has been created at Meta.** There is no business portfolio, WhatsApp Business Account, app, phone number, token or template yet, and nothing has been paid for. The API code that will send the codes is built and tested with a mocked Meta response only; no message has ever been sent. This guide lists what you, as the business owner (D118, D199), create and fill in. Do not send test messages until the template is approved and the values are in 1Password.

Facts about Meta's rules are in [PHONE_VERIFICATION_OPTIONS.md](PHONE_VERIFICATION_OPTIONS.md) section 3, each with its source link. Items marked UNVERIFIED there are still unconfirmed (for example whether business verification is required before the first authentication template send, and how long Meta takes). Recheck Meta's pages when you reach each step.

## What the API sends

- One WhatsApp **authentication template** message per code, to the member's staff-registered phone, through the Meta Cloud API (`POST https://graph.facebook.com/<version>/<phone-number-id>/messages`).
- Codes only. Reminders and notices stay push plus inbox (D110) and trainer WhatsApp reminders stay manual (D116).
- The six-digit code is sent twice, as the template's body parameter and as the parameter of its copy-code button. Meta allows at most 15 characters for it.
- Cost: **$0.0053 per authentication message to Israel** (Meta rate card effective 2026-10-01; see PHONE_VERIFICATION_OPTIONS.md), billed per delivered message. A failed delivery to a number without WhatsApp should not be charged.

## 1. Create the accounts at Meta (you do this)

1. A **Meta business portfolio** for the business that owns the app (the same business that owns the Apple Developer, Google Play and Supabase accounts, D118).
2. A **WhatsApp Business Account** in that portfolio, and a **Meta developer app** with the WhatsApp product (Cloud API) connected to it.
3. A **dedicated phone number** for the sender. It must not be registered on WhatsApp or the WhatsApp Business app, and it must be able to receive an SMS or a voice call to complete registration. Do not use the branch's regular WhatsApp number (docs/BRANCH_INFORMATION.md); that one is in use.
4. A **display name** for the number, and a payment method on the WhatsApp Business Account.
5. A **system user** in the portfolio, assigned to the app and the WhatsApp Business Account, with a **permanent access token** that has the `whatsapp_business_messaging` permission. A temporary token from the app dashboard expires within a day and is only for looking around.

Business verification is one route to a higher sending limit (below). Whether Meta requires it before you can send authentication templates is UNVERIFIED. In practice, on 2026-11-09 the owner reported that Meta would not let them add the sender number while the business was still waiting for approval, so the number, and with it the template, wait for verification. By 2026-11-10 the number was registered although verification was still pending, so the number no longer waits. Whether WhatsApp Manager lets the owner create the template before verification is still UNVERIFIED (section 2).

### Business portfolio status (2026-11-07)

- The portfolio is **Greentech**. Meta's onboarding stopped without a business website (error **#2494070**). The business website is now **https://bookandry.com** (D367). Use **https://bookandry.com/privacy** for the privacy-policy URL and **https://bookandry.com/privacy#delete** for the data-deletion URL, at Meta and at Google Play.
- The domain is **verified** in the portfolio (Settings, Domains). The home page carries Meta's `facebook-domain-verification` tag; keep it, because Meta re-checks verified domains. Meta's first check of the tag failed ("unable to find the Verification File") although the page served it; the DNS TXT option avoids the crawler if that happens again.
- **Business verification** was submitted on 2026-11-07. Meta said it answers in about two days. No answer had come by 2026-11-09. On 2026-11-10 the MCP still reported the business as not verified. It does not tell "in progress" from "rejected"; Security Center in Business settings shows which.
- **Sender number** (user-supplied, 2026-11-09): **053-356-3096** (`+972533563096`), a phone used only for the codes. The reception phone, 054-710-9495 (docs/BRANCH_INFORMATION.md), keeps texting customers and is never the sender. By 2026-11-10 the sender was registered on the Cloud API (read through the MCP).

  Before the sender number is added at Meta (section 1, item 3):
  - It must have no WhatsApp or WhatsApp Business account. If it has one, delete the account in the app (Settings, Account, Delete account); uninstalling the app is not enough.
  - Its SIM must stay active so it can receive Meta's SMS or voice-call registration code.
  - Once registered on the Cloud API, it can no longer be used in the WhatsApp app.

### Test number (Meta's "Try it out")

- Meta's free test sender can message only phone numbers on its allowed list (at most 5). A number not on it gets error **131030** "Recipient phone number not in allowed list"; add and confirm the number in the API Setup page's Recipient section first.
- The WhatsApp Business Account Meta creates for the test number holds only Meta's sample templates (`hello_world` and the "Jasper's Market" demos). Creating `gymbro_verify_code` there through the API failed on 2026-11-06 with error **10** "This WhatsApp business account does not have permission to create message template", for `he` and `en`. The real template therefore waits for the dedicated number under the business's own WhatsApp Business Account (Step 2, Production setup, with a payment method).
- The temporary token from "Generate token" expires within about a day. On 2026-11-06 Graph `v26.0` and `v27.0` answered and `v28.0` did not (error 2500), so the API's default moved to the newest, `v27.0` (Meta supports each version for about two years); the first `hello_world` went through `v26.0`.

## 2. Create the authentication template

Create **one template name** (for example `gymbro_verify_code`) with **two languages, Hebrew (`he`) and English (`en`)**. The API picks the language from the member's app language and sends the same name for both. In WhatsApp Manager (Message templates, Create template), pick plain **English**, not English (US) (`en_US`) or English (UK): the API asks for `en`, and Meta lists `en` as a separate language.

| Setting | Value |
|---|---|
| Category | Authentication |
| Code delivery | Copy code (not zero-tap or one-tap autofill) |
| `add_security_recommendation` | `true` ("For your security, do not share this code") |
| `code_expiration_minutes` | `5` (Meta allows 1 to 90) |
| Button text | Meta's default, which Meta localizes per language (custom text is optional, at most 25 characters) |
| `message_send_ttl_seconds` (message validity period) | `300`, if offered. Meta's default for authentication templates is 10 minutes, the range is 30 to 900 seconds, and Meta advises no longer than the code expiry. A code delivered after 5 minutes has already expired |
| "I didn't request a code" button | Not added (Meta beta). The API fills exactly one button, the copy-code button at index 0 |

The expiry must equal the API's code lifetime (`CHALLENGE_TTL_MS` in `apps/api/src/verification/limits.ts`, currently 5 minutes). If the lifetime is ever changed, change the template to match, so the message never promises a longer life than the API honours.

Authentication templates have fixed preset text ("<code> is your verification code."); you cannot add URLs, media or emoji. Meta decides within about 24 hours. Note the final template name. The API sends the code twice, as the body parameter and as the parameter of the button (`sub_type` `url`, index `0`), the shape Meta's copy-code send example uses.

Meta's authentication-template pages (checked 2026-11-09: [authentication templates](https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates), [copy code](https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates/copy-code-button-authentication-templates), [supported languages](https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/supported-languages), [time-to-live](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/time-to-live)) say nothing about business verification. Whether WhatsApp Manager lets the owner create the template before verification is UNVERIFIED. Those pages do not link template approval to business verification either, so preparing the template is not expected to speed verification up.

Claude Code can read the template's review status and the account's phone numbers through Meta's WhatsApp Business Tools MCP ([Meta's page](https://developers.facebook.com/documentation/mcp/whatsapp-business-tools-mcp)), but only the read-only `whatsapp-reader` agent (`.claude/agents/whatsapp-reader.md`) holds the server, with its read tools and nothing else; the lead session and every other agent have none of its tools. The first use needs your sign-in: a server declared in an agent file is not in the lead's `/mcp`, so start a session as that agent (`claude --agent whatsapp-reader`), run `/mcp`, pick `whatsapp_biz` and sign in with your Meta developer account. Sending a message or changing the account (a template, a phone number, webhooks, a verification step) needs your explicit go-ahead first, and no agent holds those tools (`.claude/rules/tools.md`). It does not create authentication templates: asked for one on 2026-11-10, it returned the account's WhatsApp Manager template page instead. You create `gymbro_verify_code` there (WhatsApp Manager, Message templates, Create template), and Claude can then read its review status.

## 3. Limits to know

- A new portfolio can message **250 unique recipients per rolling 24 hours**. The pilot launch loads the whole branch (D119), so many members verifying in the first days can reach this cap. Business verification, or 2,000 delivered high-quality template messages in 30 days, raises it to 2,000. Plan the launch day around this.
- **Error 131026** means Meta could not deliver the message: typically the number has no WhatsApp, or the person has not accepted WhatsApp's updated terms. The API treats it like any failed send (the member is not told whether the number is registered, D181). After a second code and its wait (or at once when that second code is refused for too many attempts) the app offers "Didn't get a code? Verify at reception", and a receptionist or manager approves the member in person (D201, D461, D474).
- WhatsApp proves control of a WhatsApp account on that number, not of the SIM.

## 4. 1Password: what to fill in

Everything lives in the **Projects** vault (D199). Never paste a value into chat, a file in Git or an `.env` file.

**Item `GymBro - WhatsApp`**, an API Credential item the owner created on 2026-11-06 (the empty secure note of 2026-10-23 is archived). The access token is the item's built-in **`credential`** field, which `apps/api/.env.op` references; the other values are fields with these labels. `WHATSAPP_TEST_TO` holds the verified test recipient (E.164) for one-off test sends only; the API never reads it. `META_APP_SECRET` holds the Meta app's secret (App settings, Basic), moved here by the owner on 2026-11-09; the API does not use it, and it is not in Vercel. It would only be needed to check the signatures of incoming Meta webhooks, which the API does not receive.

| Field | Where the value comes from |
|---|---|
| `credential` (the access token) | The system user's permanent token from section 1 (for now the test number's temporary token) |
| `WHATSAPP_PHONE_NUMBER_ID` | The numeric **Phone number ID** of the sender (WhatsApp, API setup page). Not the phone number itself |
| `WHATSAPP_TEMPLATE_NAME` | The approved template name from section 2 |

**Item `GymBro staging - API keys`** already has the generated `VERIFY_CODE_KEY` (32 random bytes, base64), which signs the stored code digests. Production gets its own, separately generated key when production exists.

## 5. Copy the values to Vercel

Staging stays at `VERIFY_MODE=disabled` until the template is approved and the three fields above are filled in. Then, in the Vercel project `gymbro-api-staging` (Preview and Production, sensitive):

| Vercel variable | Source |
|---|---|
| `VERIFY_MODE` | change `disabled` to `whatsapp` last, after the rest are set |
| `VERIFY_CODE_KEY` | 1Password `GymBro staging - API keys`, field `VERIFY_CODE_KEY` |
| `WHATSAPP_ACCESS_TOKEN` | 1Password `GymBro - WhatsApp`, field `credential` |
| `WHATSAPP_PHONE_NUMBER_ID` | 1Password `GymBro - WhatsApp`, same field |
| `WHATSAPP_TEMPLATE_NAME` | 1Password `GymBro - WhatsApp`, same field |
| `WHATSAPP_GRAPH_VERSION` | optional; defaults to `v27.0` |

The API refuses to start with `VERIFY_MODE=whatsapp` if any of the three WhatsApp values or the code key is missing, so an incomplete setup fails at deployment rather than silently sending nothing. Remove the old `TWILIO_*` variables; the API ignores them.

For local runs that use real values, read them through the committed reference file instead of a plaintext copy: `op run --env-file=apps/api/.env.op -- <command>` (`apps/api/.env.op` holds only `op://` references). Local development normally uses `VERIFY_MODE=dev` and needs none of this.

## 6. What the API logs

On a failed send the API writes one line with the event `whatsapp_send_failed`, the HTTP status (null for a network error or timeout) and Meta's numeric error code (null if absent). It never logs the code, the phone number, the token or Meta's response text.
