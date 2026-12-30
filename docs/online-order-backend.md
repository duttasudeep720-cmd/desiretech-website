# Account management order backend boundary

## Current deployment and behavior

The website deploys as a static Jekyll site to GitHub Pages. There is no deployed or configured order API, database, private server environment, or approved order notification channel. A Worker and D1 implementation has since been added to the repository, but it remains inactive until the activation requirements below are met. Existing account audit enquiries go to Tally; other enquiries use WhatsApp. Neither is treated as an order database here.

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

There is no public admin view or order inbox. Order records are reviewed manually in the authenticated Cloudflare D1 dashboard. The configured retention policy is 90 days from submission; the scheduled Worker cleanup deletes records older than that period. No approved automated notification mechanism is configured. Before enabling the endpoint, Desiretech needs to select and configure an affordable secure backend and private admin access, decide retention/deletion and privacy notice requirements, and define who manually reviews order references and contacts customers. Do not send email or WhatsApp notifications from this release. Do not expose order details in public files, query strings, analytics events, or logs. Restrict access, encrypt transport and stored records, avoid logging request bodies, and document operational ownership before launch.

No payment gateway, payment link, payment SDK, recurring charge, or automatic renewal is enabled or implied by this contract. Gateway work needs a separate approved phase.

The four fixed-price account management options are the only services in this checkout. Myntra Seller Onboarding keeps its existing enquiry/payment-after-successful-onboarding model. Blinkit Brand Onboarding, Catalogue & Listing Optimization, and Marketplace Advertising & Growth Support remain request-a-quotation or consultation services through their existing pages.

## Cloudflare Worker and D1 implementation

The follow-up implementation is in `cloudflare/order-api/`. It uses a Worker endpoint on the provider's `workers.dev` hostname and a D1 database, so it does not need a custom DNS record or route. The Worker accepts only same-site origins listed in `ALLOWED_ORIGINS`, caps JSON bodies, validates the service and price on the server, rejects unexpected fields, applies a per-IP request limit, and handles duplicate retries with an idempotency key. It does not expose an order-list API. The operator views and updates records in the authenticated Cloudflare dashboard using the SQL below.

### Activation requirements

This repository has no Wrangler CLI, Cloudflare account context, D1 database ID, or chosen retention period. The Worker therefore is not deployed and cannot accept requests as committed. Keep `window.DESIRETECH_ORDER_API_URL` empty until all of these are done:

1. Confirm the Cloudflare account is on Workers Free and create the D1 database `desiretech-orders`; do not upgrade or enter a paid plan. The code uses the free `workers.dev` hostname and makes no DNS changes.
2. Apply `migrations/0001_initial.sql`, set the resulting database ID in `wrangler.jsonc`, and configure `DATA_RETENTION_DAYS=90` in the Worker environment. This value is deliberately required: without a valid value, the Worker returns 503 and the scheduled daily cleanup does not delete records.
3. Generate an unpredictable secret of at least 32 characters and set it only as the Worker secret `ORDER_HASH_SECRET` (for example, with `wrangler secret put ORDER_HASH_SECRET`). It keys the stored IP and payload fingerprints. Do not commit or place it in the site config.
4. Confirm who may read customer details in the Cloudflare dashboard and give only those operators the needed D1 permissions. Cloudflare account membership is the admin boundary; there is no public admin route.
5. Publish the order-request privacy notice at `https://desire2tech.in/privacy-policy/`. The notice describes the collected fields, purposes, Cloudflare storage, security measures and 90-day retention period. The notice must be reviewed and actually published before API activation. Configure the site with the deployed HTTPS Worker URL by setting `window.DESIRETECH_ORDER_API_URL` in `account-management/order/order-config.js`. The URL is public configuration, not a secret. Then verify create, retry, validation, and scheduled deletion in a non-production test database before accepting customer orders.

Cloudflare documents a Workers Free limit of 100,000 requests per day and D1 Free limits of 5 million rows read/day, 100,000 rows written/day, and 5 GB storage. Stay within those limits; do not upgrade to Workers Paid, which has a monthly minimum charge. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

### Manual order review

In the D1 dashboard query tool, use an allowlisted query to review current orders:

```sql
SELECT order_reference, service, amount_inr, full_name, business_name,
       whatsapp, email, seller_status, store_url, requirements,
       consented_at, created_at, status
FROM orders
ORDER BY created_at DESC;
```

To update one order, replace the reference with the exact server-generated reference and choose one of the schema's allowed statuses. Record `Paid` only after separately verified evidence; the Worker itself never records a payment.

```sql
UPDATE orders
SET status = 'Awaiting Payment Instructions'
WHERE order_reference = 'DT-REPLACE-WITH-ORDER-REFERENCE';
```

The daily scheduled Worker deletes order rows after the configured retention period and removes stale hashed rate-limit entries. No automated email or WhatsApp messages are sent. Use the order reference to contact the customer manually through the supplied details.
\n\n### Approved retention and privacy notice\n\nDesiretech has selected a **90-day retention period** for order records, measured from the server-created submission timestamp. `DATA_RETENTION_DAYS` must be configured as `90` in the Worker environment before deployment. The scheduled daily cleanup deletes records older than the configured period, irrespective of order status; operators must therefore export or otherwise handle any records that need to be retained for a separate lawful purpose before expiry. Do not extend retention informally or silently.\n\nThe customer-facing order privacy notice is maintained at `privacy-policy/index.html` and linked from the order-form consent text. It is a draft for review in this PR; it is not live until the website change is merged and deployed. Confirm the final notice and contact details before activating the Worker.\n