# Branch location and member WhatsApp contact — planning

October 11, 2026. Explicit user-supplied facts and feature request. Pilot building is authorized (D155); no map, live integration, chat or message has been created. This is common app information; exact first-pilot release placement remains open and does not add gate/classes/commerce.

| Field | User-supplied value | Status |
|---|---|---|
| Branch | Gold's Gym Landmark | Named pilot branch |
| Address | HaArba'a St 13, Tel Aviv-Yafo, Israel | Recorded from user; exact map pin/entrance not independently verified |
| Member contact WhatsApp | +972 54-710-9495 | Branch's current regular/private WhatsApp number; not WhatsApp Business API. The user confirmed on 2026-11-09 that it is the reception phone used to text customers. It is never the code sender. |
| Verification-code sender | +972 53-356-3096 (`+972533563096`) | User-supplied on 2026-11-09: a separate phone used only for the WhatsApp sign-in codes, through the Meta Cloud API (D200, D376). Not yet registered at Meta. See [WHATSAPP_SETUP](pilot/WHATSAPP_SETUP.md) |
| Chain customer service | +972 53-395-8019 (`+972533958019`) | User-supplied on 2026-11-09 as the chain's customer service number. A manager enters it in the customer service field of the branch information page (D208); it is not in any seed or fixture. Members reach it as a WhatsApp chat, not a call (D531). Not opened or tested: the owner confirms once that it has an active WhatsApp account |
| Normalized international number | +972547109495 | Formatting normalization, not verification of number ownership |
| Click-to-chat | https://wa.me/972547109495 | Number-formatted link; not opened/tested or a sent message |

D208 (October 23, 2026) makes this a first-pilot branch information page, reachable before sign-in from the phone login screen and after sign-in. Managers maintain the photos, address and map location, and two numbers: the branch's own reception WhatsApp number and customer service, which opens a WhatsApp chat since D531 (D411 removed the separate reception phone and its call button); the page also shows this week's opening hours and, after sign-in only, the trainer and consultant list. See [DECISIONS.md](DECISIONS.md) D208.

## Membership plans — user-supplied, October 23, 2026

Reference information for D206 (membership status). The app records each member's membership expiry date, entered manually by staff; it does not sell, bill, renew or cancel memberships, and these prices are not used by any pilot feature. User's words: "the gym's different membership plans are : 1. 259 NIS a month for 60 months + 100 NIS reg fee, no commitment ( 30 days notice for cancelling, with no cancellation fees ) 2. 299 NIS a month + 100 reg fee for 60 months ( 72 hour notice for canceling, no cancellation fees ) 3. 239 NIS times 12 installments transaction on your credit card + 100 NIS reg fee ( canceling comes with tax that is set by Israeli law 'החוק להגנת הצרכן' ) -> this one is 1 year commintment. 4. a single month membership for 500 NIS 5. a two week membership for 400 NIS".

| Plan | Price | Registration fee | Term and commitment | Cancellation |
|---|---|---|---|---|
| 1 | 259 NIS a month | 100 NIS | "for 60 months", no commitment | 30 days' notice, no cancellation fee |
| 2 | 299 NIS a month | 100 NIS | "for 60 months" | 72 hours' notice, no cancellation fee |
| 3 | 239 NIS × 12 credit-card instalments | 100 NIS | One-year commitment | Cancellation charge as set by the Consumer Protection Law (חוק הגנת הצרכן) |
| 4 | 500 NIS | Not stated | Single month | Not stated |
| 5 | 400 NIS | Not stated | Two weeks | Not stated |

To confirm with the user before any use: what "for 60 months" means for plans 1 and 2 (a maximum term or a price guarantee); whether plans 4 and 5 carry the registration fee. The cancellation-law terms are recorded as stated and have not been checked against the law.

## Regular and special-date hours — D150/D151

User-supplied Landmark TLV regular hours, **Asia/Jerusalem**:

| Days | Opening windows |
|---|---|
| Sunday–Thursday | 06:00–23:00 |
| Friday | 07:00–17:00 |
| Saturday | 08:00–13:00 and 17:00–22:00 |

Saturday has two windows; 13:00–17:00 is closed. D150 confirms these branch hours as the maximum provider-default availability. Managers maintain regular hours and special hours/closures for individual Israeli holidays and other dates (D151); no holiday label automatically supplies hours or closure. Provider defaults shrink to special hours on those dates. Actual dated values remain manager input. D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 keeps affected existing appointments and flags them for providers/managers to move or cancel without automatic cancellation/refund; removed time is no longer bookable. Provider availability and conflict checks also remain. Manager booking-hours maintenance supports the pilot; member-facing hours/popup and announcements remain later. See [hours planning](OPENING_HOURS_AND_ANNOUNCEMENTS.md) and [pilot model](pilot/DATA_MODEL_AND_API.md).

## Requested experience and proposed placement

User requests a location item in a menu, small map preview and buttons for Google Maps, Apple Maps and Waze. Also a WhatsApp button for members to contact the branch. Proposed menu: “Gym information / מידע על הסניף,” containing branch name/address, compact destination map preview, navigation-provider buttons and “Contact us on WhatsApp / צרו קשר בוואטסאפ.” Phone/web parity is proposed for this common information screen.

Use text labels beside icons; permit copy address. The contact action opens a chat for the user to send voluntarily. Optional prefilled text, business response times and team access to replies remain open. Do not automatically include member IDs, appointment details, health notes or other personal data. No guarantee of immediate reply. Contact button is distinct from staff prepared reminders and future WhatsApp Business API; no Business API account/template/inbox inferred.

## Map and link plan

Store branch address separately from verified coordinates/provider place IDs and public entry/parking instructions. Have branch staff verify the entrance/pin before activation. Don't invent coordinates from the street name or use device coordinates as the gym location. A destination preview does not need our app to request the member's location; external navigation handles origin according to its own permissions.

Google Maps search/directions URLs require api=1 and encoded query/destination. Place IDs improve establishment precision. Apple has current unified URLs with OS-version considerations and legacy map links; test supported devices/browser fallback. Waze HTTPS deep links support web/app behavior; avoid assuming a waze:// app is installed. Search-by-address drafts are not proof of the correct destination. Three provider buttons stay explicit rather than launching one automatically.

User-supplied place link (2026-10-29, D266), the destination the Google Maps button must open: https://www.google.com/maps/place/Gold's+Gym+Landmark/@32.0707627,34.7749377,15z/data=!3m1!4b1!4m6!3m5!1s0x151d4b006353851b:0xa74ce7bc37f1352f!8m2!3d32.0707449!4d34.7852374!16s%2Fg%2F11xf_m5btf — place coordinates 32.0707449, 34.7852374 (the `@` part is only the viewport), Google CID `0xa74ce7bc37f1352f` = 12055265098142397743, so the place opens at https://maps.google.com/?cid=12055265098142397743. A manager pastes this link into the branch location editor; the pin still needs the staff entrance check above before activation.

Example URL shapes for later implementation, not tested pins:

- Google: https://www.google.com/maps/search/?api=1&query=Gold%27s%20Gym%20Landmark%2C%20HaArba%27a%20St%2013%2C%20Tel%20Aviv-Yafo
- Apple current search: https://maps.apple.com/search?query=Gold%27s%20Gym%20Landmark%2C%20HaArba%27a%20St%2013%2C%20Tel%20Aviv-Yafo
- Waze search: https://waze.com/ul?q=HaArba%27a%20St%2013%2C%20Tel%20Aviv-Yafo

Map rendering library and tile/preview provider are separate choices. Free/open-source rendering does not supply unrestricted map imagery. Select static/interactive preview after attribution, cost, network and provider terms review; no API key or service provisioned. Preserve readable address and links if preview fails. Do not reuse a screenshot without appropriate map rights. OpenStreetMap data attribution and public tile-server usage constraints still apply; don't treat its volunteer tile server as an unlimited production CDN.

## Validation to perform later

Correct branch/entrance across all providers; native installed/uninstalled apps; iOS/Android/browser and older supported Apple versions; Hebrew labels/address encoding; keyboard/VoiceOver/TalkBack; external app cancelled/unavailable; preview offline/error; contact link with/without WhatsApp; switching branches; audited edits to public contact/pin. Recheck that no location or message is automatically sent. None of these app tests has occurred.

## Primary references

[Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started), [Apple unified URLs](https://developer.apple.com/documentation/mapkit/unified-map-urls), [Apple legacy map links](https://developer.apple.com/library/archive/featuredarticles/iPhoneURLScheme_Reference/MapLinks/MapLinks.html), [Waze deep links](https://developers.google.com/waze/deeplinks), [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/), [OSM attribution](https://osmfoundation.org/wiki/Attribution_Policy), [WhatsApp click-to-chat](https://faq.whatsapp.com/5913398998672934/?locale=en_US).

Map references inspected through four Exa searches (twelve candidate slots); WhatsApp primary guidance was fetched in prior pilot research. Public branch facts above are user-provided, not conclusions from provider docs.
