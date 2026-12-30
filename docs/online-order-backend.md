# Account management order backend boundary

## Current deployment and behavior

The website deploys as a static Jekyll site to GitHub Pages. The repository has no order API, database, private server environment, or approved order notification channel. Existing account audit enquiries go to Tally; other enquiries use WhatsApp. Neither is treated as an order database here.

The order page validates its fields in the browser and shows the selected marketplace and monthly fee. Until a backend endpoint is configured, submitting valid details tells the visitor that the request was not sent or saved. It does not create an order reference, claim that an order was received, or retain the details in browser storage. The WhatsApp contact link remains available as an enquiry route.

When an approved HTTPS backend is deployed, set `window.DESIRETECH_ORDER_API_URL` to its same-site or explicitly approved endpoint before `order.js` runs. Do not put credentials or secret keys in that setting. The backend, rather than the browser, must create references and persist records.

## POST request contract

`Content-Type: application/json`; `Idempotency-Key` is a random request key reused when retrying the identical payload and replaced when the payload changes. Request fields:

- `service`: one of `myntra`, `amazon`, `flipkart`, `meesho`.
- `displayedAmount`: integer rupees, included for mismatch detection only. Server-side service configuration is authoritative: Myntra 5000, others 3500.
- `customer`: `fullName`, `businessName`, `whatsapp`, and nullable `email`, `sellerStatus`, `storeUrl`, `requirements`.
- `consent`: `{ "accepted": true, "version": "order-request-v1" }`.

The backend must validate the allowlisted service and price, normalize and validate lengths/formats, reject request forgery and unsafe URLs as appropriate, rate limit and apply spam controls, enforce idempotency, and timestamp the accepted order and consent on the server. It must never accept passwords, OTPs, marketplace credentials, payment details, or secret keys.

On successful durable creation, return HTTP 201 (or an idempotent replay response) with JSON:

```json
{
  "orderReference": "server-generated-reference",
  "status": "Awaiting Payment Instructions"
}
```

`status` must initially be `Payment Pending` or `Awaiting Payment Instructions`. Return no customer data in the response. Do not mark the order paid without separately verified evidence. Return an error response for rejected or unavailable submissions; the frontend does not show the received confirmation unless the response includes a valid reference and allowed initial status.

## Admin, privacy, and notifications

There is currently no admin view, order inbox, storage, retention policy, or approved notification mechanism in this repository. Before enabling the endpoint, Desiretech needs to select and configure an affordable secure backend and private admin access, decide retention/deletion and privacy notice requirements, and define who manually reviews order references and contacts customers. Do not send email or WhatsApp notifications from this release. Do not expose order details in public files, query strings, analytics events, or logs. Restrict access, encrypt transport and stored records, avoid logging request bodies, and document operational ownership before launch.

No payment gateway, payment link, payment SDK, recurring charge, or automatic renewal is enabled or implied by this contract. Gateway work needs a separate approved phase.

The four fixed-price account management options are the only services in this checkout. Myntra Seller Onboarding keeps its existing enquiry/payment-after-successful-onboarding model. Blinkit Brand Onboarding, Catalogue & Listing Optimization, and Marketplace Advertising & Growth Support remain request-a-quotation or consultation services through their existing pages.
