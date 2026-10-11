# Branch location and member WhatsApp contact — planning

October 11, 2026. Explicit user-supplied facts and feature request. Planning only; no map, live integration, chat or message created. This is common app information; exact first-pilot release placement remains open and does not add gate/classes/commerce.

| Field | User-supplied value | Status |
|---|---|---|
| Branch | Gold's Gym Landmark | Named pilot branch |
| Address | HaArba'a St 13, Tel Aviv-Yafo, Israel | Recorded from user; exact map pin/entrance not independently verified |
| Member contact WhatsApp | +972 54-710-9495 | Branch's current regular/private WhatsApp number; not WhatsApp Business API |
| Normalized international number | +972547109495 | Formatting normalization, not verification of number ownership |
| Click-to-chat | https://wa.me/972547109495 | Number-formatted link; not opened/tested or a sent message |

## Requested experience and proposed placement

User requests a location item in a menu, small map preview and buttons for Google Maps, Apple Maps and Waze. Also a WhatsApp button for members to contact the branch. Proposed menu: “Gym information / מידע על הסניף,” containing branch name/address, compact destination map preview, navigation-provider buttons and “Contact us on WhatsApp / צרו קשר בוואטסאפ.” Phone/web parity is proposed for this common information screen.

Use text labels beside icons; permit copy address. The contact action opens a chat for the user to send voluntarily. Optional prefilled text, business response times and team access to replies remain open. Do not automatically include member IDs, appointment details, health notes or other personal data. No guarantee of immediate reply. Contact button is distinct from staff prepared reminders and future WhatsApp Business API; no Business API account/template/inbox inferred.

## Map and link plan

Store branch address separately from verified coordinates/provider place IDs and public entry/parking instructions. Have branch staff verify the entrance/pin before activation. Don't invent coordinates from the street name or use device coordinates as the gym location. A destination preview does not need our app to request the member's location; external navigation handles origin according to its own permissions.

Google Maps search/directions URLs require api=1 and encoded query/destination. Place IDs improve establishment precision. Apple has current unified URLs with OS-version considerations and legacy map links; test supported devices/browser fallback. Waze HTTPS deep links support web/app behavior; avoid assuming a waze:// app is installed. Search-by-address drafts are not proof of the correct destination. Three provider buttons stay explicit rather than launching one automatically.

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
