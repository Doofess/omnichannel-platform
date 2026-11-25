# Map brand requests: Google Maps and Waze

Status: drafts, written by Claude on 2026-11-18 for D460 (change-list item L20). The user sends them; nothing has been sent from this repository. **Sent by the user on 2026-11-25:** the Waze brand request form (assets ticked: Logo and Brand visual assets; with a one-page PDF overview holding drawn mock-ups of the branch page and no Waze logo; Waze says it answers within 5 business days) and the Partner Marketing Hub application, for Google Maps only (the hub said about one day). No answer yet. Words in [brackets] are for the user to fill in. Once a brand answers, D416 step 6 of `docs/superpowers/plans/2026-11-11-android-change-list.md` switches its button to the round logo.

## What the brands' own pages say (read 2026-11-18)

These are research findings, not decisions.

- **Google Maps.** The [geo guidelines](https://about.google/brand-resource-center/products-and-services/geo-guidelines/) say "You're also welcome to link to Google Maps with text or a button on your website, such as 'View on Google Maps' or 'Open with Google Maps.'" They also say "You may only use approved versions of our marks". The page says nothing about a Maps icon on a button in another company's app. It also says "You generally don't need to submit a request to use our mapping products for the purposes covered in these guidelines", and for uses that are not allowed, "we're not able to grant exceptions." The detailed Maps brand pages (logo files and icon rules) are on Google's [Partner Marketing Hub](https://partnermarketinghub.withgoogle.com/brands/google-maps/overview/brand-introduction/) and need an approved application before they can be read. Google's general [brand request form](https://support.google.com/contact/brand_request_form) leads to the same hub.
- **Waze.** Its [brand request form](https://support.google.com/waze/contact/waze_brand_requests) reads: "Please complete this form to request approval to use our logo, our product, or our brand name, and we will respond within 5 business days." The form asks where the asset will be used ("App" is one choice), for a PDF overview and for a desired launch date. The [deep-link documentation](https://developers.google.com/waze/deeplinks) offers no ready-made button or logo.

So the routes are different. Waze is asked directly. For Google, the step is to get access to the Maps brand pages and follow what they allow; there is no exception to ask for.

## What the app does today and would do

The branch page (Android, and the staff-only Windows app) shows the branch's location as two buttons, "Google Maps" and "Waze". Each opens the branch's location through that app's ordinary `https://` link. With approval, each becomes a round 48 dp button showing only that app's own logo, unchanged and in its own colours, with the app's name as the screen-reader label. Nothing else uses either brand: no maps are embedded, no data is taken from either service, and nothing suggests partnership or endorsement.

## Waze: the form

Form: https://support.google.com/waze/contact/waze_brand_requests

- **Company / organisation:** [business name]
- **Contact name and email:** [name], [email]
- **Where the asset will be used:** App (Android now; iOS later; plus a Windows app used only by gym staff).
- **Which asset:** the Waze logo (the round icon), on a button that opens the user's Waze at a gym's address.
- **Description of the use** (paste):
  > We make a booking app for gyms in Israel. The first gym is one branch in Tel Aviv. Each branch has a page with its address, and on that page a button opens the branch's location in Waze through a standard Waze link (`https://waze.com/ul?...`). We would like that button to show the Waze logo, unchanged and in its own colours, instead of the word "Waze". The logo appears only on that button, the button only opens Waze, and the app's name stays as the button's accessibility label. We do not embed Waze, use Waze data, or present Waze as a partner or sponsor. The app is free for the gym's members and will be published on Google Play and the App Store.
- **Desired launch date:** [date: the pilot launch, or "as soon as approved"]
- **PDF overview:** a one-page PDF with:
  1. The paragraph above.
  2. A screenshot of the branch page today, with the word buttons.
  3. A mock-up of the same page with the round Waze button beside the round Google Maps one. Use a neutral circle where the logo would go, or Waze's logo if the form's guidance allows it in a mock-up.
  4. The planned size (a 48 dp circle with the logo at 28 dp) and the statement that the logo is never recoloured, cropped or animated.
  5. Contact details.

  Claude can draw up the PDF from this text and the screenshots when asked.

## Google Maps: getting to the brand rules

1. Apply for access on the [Partner Marketing Hub](https://partnermarketinghub.withgoogle.com/) with the business's Google account. The application asks who you are and why you need the brand resources. Paste:
   > We make a gym booking app (Android, iOS later, and a Windows app for gym staff) that links to Google Maps. A button on each branch's page opens the branch's location in Google Maps through a standard `https://` Maps link. We want to follow the Google Maps brand guidelines for that button, including whether and how the Google Maps icon may appear on it, and to use only the approved files.
2. Once access is granted, read the Google Maps pages for "linking to Google Maps" and the icon's use by third parties. Download the approved icon only if those pages allow it on a link button. If they do, the file and the page that allows it go to Claude for D416 step 6.
3. If the pages allow only a text button, the button keeps the words "Google Maps". Google says it grants no exceptions, so there is nothing further to request. The text "Open with Google Maps", which the public page names, could replace "Google Maps" if the user wants it (a string change for the user's approval).
