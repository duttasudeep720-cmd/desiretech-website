# Desiretech analytics setup

This site uses a small, dependency-free JavaScript tracker. Provider settings live in [`analytics-config.js`](analytics-config.js), while consent and event handling live in [`analytics.js`](analytics.js). Both scripts are loaded once on each active HTML page. The legacy Shipfound tracker include was removed to avoid a second page analytics source.

## Configure providers

The example below uses placeholders for illustration only. Put the actual configured provider IDs and Cloudflare token in `analytics-config.js`. Never include real tokens or credentials in documentation examples.

```js
window.DESIRETECH_ANALYTICS_CONFIG = Object.freeze({
  ga4MeasurementId: "G-XXXXXXXXXX", // Replace with the GA4 web stream Measurement ID
  clarityProjectId: "YOUR_CLARITY_PROJECT_ID", // Replace with the Clarity Project ID
  cloudflareToken: "YOUR_CLOUDFLARE_BEACON_TOKEN", // Replace with the Cloudflare Web Analytics token
  consentStorageKey: "desiretech_analytics_consent",
  utmStorageKey: "desiretech_utm_attribution"
});
```

The provider IDs and token are available in each provider's web property/project setup. Keep a provider's placeholder in `analytics-config.js` until its real ID or token is available; the tracker skips unconfigured providers. There are no npm packages, API keys, or paid dependencies to install. Cloudflare's beacon token is public client-side configuration, not a secret.

## Consent behavior

On a new visit, the site displays an analytics choice. Nothing from GA4, Clarity, or Cloudflare loads before a visitor allows analytics. A choice is saved in local storage as `granted` or `denied`; returning visitors keep that choice. To show the choice again during setup, clear the `desiretech_analytics_consent` local-storage item for the site. To revoke an existing choice, set that item to `denied` and reload. A denied visitor receives no analytics requests.

All three providers are gated together so the consent choice applies consistently. Set real provider values only after the site's consent and privacy notices are ready for the intended use of those providers.

The Cloudflare Web Analytics beacon uses Cloudflare's manual module script and is initialized at most once per page after consent. Keep Cloudflare automatic beacon injection disabled; edge injection would load outside this consent gate and could create a second beacon.

## Events and attribution

The tracker sends these event names to GA4 after consent:

| Event | Trigger | Event fields |
| --- | --- | --- |
| `page_view` | Page load with GA4 enabled | page path and available UTM attribution |
| `whatsapp_click` | Click on a WhatsApp link | page path and WhatsApp domain |
| `service_cta_click` | Click on a Myntra, Blinkit, or account-management link | page path and service key |
| `contact_form_cta_click` | Click on a catalog or account Tally CTA | page path, form provider, service key |
| `contact_form_submit` | Submit an on-site contact form | page path, form ID, service key |

UTM parameters (`utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, and `utm_content`) are retained for the current browser session and attached to these GA4 events. The first page with UTMs is kept as `landing_page`; later UTMs can update the session's campaign values.

Events never read link text, form field values, names, email addresses, phone numbers, message text, WhatsApp URLs' query strings, or WhatsApp message contents. The homepage contact form continues to open WhatsApp as before; the `contact_form_submit` event only records that the form was submitted. Tally forms open on Tally, so the site records their CTA click rather than claiming to observe a submission on the external service. Clarity is not initialized on the growth-discovery page because its on-screen results can contain visitor-entered details. Review Clarity's masking/privacy settings against current and future page content before enabling it.

## Add or remove a page

For a root page, add these tags before `</head>`:

```html
<script defer src="analytics-config.js"></script>
<script defer src="analytics.js"></script>
```

For a page in a subdirectory, prefix both paths with `../`. Do not add a second copy of either script to a page. The delegated click listener detects WhatsApp, Tally, Myntra, Blinkit, and account-management links from their destinations and labels.

## Deployment

The project is static HTML. Commit the two analytics scripts, this guide, and the page includes with the site. Once provider IDs are available, update only `analytics-config.js`; no build step is needed.
